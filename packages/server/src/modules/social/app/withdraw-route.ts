import type { ClientWithCoreApi } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { recordMetric } from "@blast/core/lib/metrics.ts";
import { USDC_COIN_TYPE, USDC_MIN_WITHDRAW_ATOMS } from "@blast/core/lib/sui/coin-types.ts";
import { payeeProblem } from "@blast/core/lib/sui/ids.ts";
import { buildGaslessWithdrawal, isShortBalance, withdrawTransaction } from "@blast/core/lib/sui/withdraw-transaction.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { APP_ENDS_AFTER_MS, endingAt } from "@blast/core/modules/sponsor/end-time.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import {
  APP_SIGN_BODY_BYTES,
  APP_WALLET_SEND_PATH,
  APP_WALLET_WITHDRAW_PATH,
  appSendRequestSchema,
  appWithdrawRequestSchema,
  type AppSendResponse,
  type AppWithdrawResponse,
} from "@blast/core/modules/social/contracts/app-wallet.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { readTransfer, sameTransfer, transferBody } from "@blast/server/modules/social/coins/transfers.ts";
import { readSocialJsonWithSchema, type SocialRequestContext, type SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import type { PresaleSponsorService } from "@blast/server/modules/sponsor/service.ts";

import { transactionBytes } from "../telegram/privy-sui.ts";

export type SocialAppWithdrawDependencies = Readonly<{
  kit: SocialRouteKit;
  /** The primary: a withdrawal recorded a moment ago must be seen. */
  database: () => ReadableDatabase;
  client: () => ClientWithCoreApi;
  sponsor: () => Pick<PresaleSponsorService, "sponsor">;
  findWallet: (did: string) => Promise<string | null>;
  now?: () => number;
}>;

/** What stopped a withdrawal from being built, in this route's own codes. Nothing was sent. */
function buildRefusal(error: unknown): unknown {
  if (isShortBalance(error)) return new SocialRouteError("insufficient_balance");
  if (!(error instanceof PresaleRouteError)) return error;
  switch (error.code) {
    case "rate_limited":
    case "budget_exceeded":
      return new SocialRouteError("rate_limited", { retryAfterSeconds: error.retryAfterSeconds ?? undefined });
    case "dry_run_failed":
      return new SocialRouteError("dry_run_failed");
    default:
      return new SocialRouteError("service_unavailable", { retryAfterSeconds: error.retryAfterSeconds ?? undefined });
  }
}

/**
 * The website builds a withdrawal in the page with Sui's TypeScript kit. The
 * iPhone app has no such kit, so these routes build the same transaction and
 * send the signed one. Neither signs.
 */
export function createSocialAppWithdrawRoutes(dependencies: SocialAppWithdrawDependencies) {
  const { kit, database, client, sponsor, findWallet } = dependencies;
  const now = dependencies.now ?? Date.now;

  async function sender(context: SocialRequestContext): Promise<string> {
    if (context.caller?.kind !== "privy") throw new SocialRouteError("unauthorized");
    const address = await findWallet(context.caller.did);
    if (address === null) throw new SocialRouteError("blast_wallet_missing");
    return address;
  }

  return Object.freeze({
    withdraw: kit.route(
      { name: `POST ${APP_WALLET_WITHDRAW_PATH}`, auth: "account", account: "required", bucket: "social_transfer", cache: "private" },
      async (context) => {
        const input = await readSocialJsonWithSchema(context.request, appWithdrawRequestSchema);
        const address = await sender(context);
        if (input.recipient === address || payeeProblem(input.recipient) !== null) throw new SocialRouteError("invalid_recipient");
        const atoms = BigInt(input.amount);
        const gasless = input.coin_type === USDC_COIN_TYPE;
        if (gasless && atoms < USDC_MIN_WITHDRAW_ATOMS) throw new SocialRouteError("invalid_amount");

        // One id, one transaction: with a digest on record it may already be on Sui.
        const recorded = await readTransfer(database(), input.request_id);
        if (recorded && recorded.account_id !== context.account!.account_id) throw new SocialRouteError("not_found");
        const intent = { sender: address, recipient: input.recipient, coinType: input.coin_type, amount: input.amount, fee: "sponsored" } as const;
        if (recorded && (recorded.digest !== null || !sameTransfer(recorded, intent))) throw new SocialRouteError("transfer_conflict", { extra: { transfer: transferBody(recorded) } });

        const transaction = withdrawTransaction({ coinType: input.coin_type, atoms, recipient: input.recipient }, address);
        try {
          if (gasless) {
            const bytes = await buildGaslessWithdrawal(client(), transaction);
            const body: AppWithdrawResponse = {
              transaction_bytes: toBase64(bytes),
              digest: TransactionDataBuilder.getDigestFromBytes(bytes),
              reservation_id: null,
              // Sui keeps it valid for this epoch and the next, up to two days.
              expires_at_ms: null,
            };
            return context.json(body);
          }
          const kindBytes = await transaction.build({ client: client(), onlyTransactionKind: true });
          const reserved = await sponsor().sponsor({
            caller: context.caller!,
            intent: "withdraw",
            presaleId: null,
            sender: address,
            kindBytes: endingAt(kindBytes, now() + APP_ENDS_AFTER_MS),
            ip: context.client.rateKey,
            signal: context.request.signal,
          });
          const body: AppWithdrawResponse = {
            transaction_bytes: reserved.transaction_bytes,
            digest: TransactionDataBuilder.getDigestFromBytes(Buffer.from(reserved.transaction_bytes, "base64")),
            reservation_id: reserved.reservation_id,
            expires_at_ms: reserved.expires_at_ms,
          };
          return context.json(body);
        } catch (error) {
          throw buildRefusal(error);
        }
      },
    ),
    send: kit.route(
      { name: `POST ${APP_WALLET_SEND_PATH}`, auth: "account", account: "required", bucket: "social_app_wallet", cache: "private" },
      async (context) => {
        const input = await readSocialJsonWithSchema(context.request, appSendRequestSchema, APP_SIGN_BODY_BYTES);
        const address = await sender(context);
        let bytes: Uint8Array;
        try {
          bytes = transactionBytes(Buffer.from(input.transaction_bytes, "base64"), address);
        } catch {
          throw new SocialRouteError("invalid_request");
        }
        const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
        let outcome: AppSendResponse["outcome"];
        try {
          // The request's own signal is left out: a phone that hangs up must not turn a send into a guess.
          const answer = await client().core.executeTransaction({ transaction: bytes, signatures: [input.signature] });
          outcome = answer.$kind === "Transaction" ? "success" : "failure";
        } catch {
          outcome = "unknown";
        }
        recordMetric("social.app_send", { outcome });
        const body: AppSendResponse = { digest, outcome };
        return context.json(body);
      },
    ),
  });
}

export type SocialAppWithdrawRoutes = ReturnType<typeof createSocialAppWithdrawRoutes>;
