import { createHash } from "node:crypto";

import { bcs } from "@mysten/sui/bcs";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { recordMetric } from "@blast/core/lib/metrics.ts";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { readWithdrawal } from "@blast/core/lib/sui/read-withdrawal.ts";
import { MAIN_WALLET_PREFIX } from "@blast/core/lib/privy-adapter/wallet-role.ts";
import type { PrivyProviderGateway } from "@blast/core/lib/privy-adapter/types.ts";
import { GATE_LIFETIME_SECONDS } from "@blast/core/lib/web-security/api-gate-protocol.ts";
import { issueGateCookie, type GateKeys } from "@blast/core/lib/web-security/gate-cookie.ts";
import {
  APP_PROOF_LIFETIME_MS,
  APP_SESSION_PATH,
  APP_SIGN_BODY_BYTES,
  APP_WALLET_PATH,
  APP_WALLET_SIGN_PATH,
  appSignRequestSchema,
  type AppSession,
  type AppSignResponse,
  type AppWallet,
} from "@blast/core/modules/social/contracts/app-wallet.ts";
import { APP_LATEST_END_MS } from "@blast/core/modules/sponsor/end-time.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { readSocialJsonWithSchema, type SocialRequestContext, type SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

import { canReceive, type TransferRow } from "../coins/transfers.ts";
import type { createManualPrivy } from "../telegram/privy-manual.ts";
import { SigningRequestError, transactionBytes } from "../telegram/privy-sui.ts";

type Privy = Pick<NonNullable<ReturnType<typeof createManualPrivy>>, "wallets" | "approve">;

export type SocialAppRoutesDependencies = Readonly<{
  kit: SocialRouteKit;
  gateKeys: () => GateKeys;
  /** The registered Blast wallet of a Privy user, or null without one. Never makes one. */
  findWallet: (did: string) => Promise<string | null>;
  createWallet: PrivyProviderGateway["createEmbeddedSuiWallet"];
  privy: () => Privy;
  /** The withdrawal this account recorded under this digest, on the primary. */
  recordedTransfer: (accountId: string, digest: string) => Promise<Pick<TransferRow, "recipient" | "coin_type" | "amount"> | null>;
  /** Sui's epoch now. */
  currentEpoch: (signal: AbortSignal) => Promise<bigint>;
  now?: () => number;
}>;

/** The app signs in with Privy only, so a website wallet session has no place here. */
function privyDid(context: SocialRequestContext): string {
  if (context.caller?.kind !== "privy") throw new SocialRouteError("unauthorized");
  return context.caller.did;
}

const SUI_PACKAGES = new Set(["0x1", "0x2"].map((id) => normalizeSuiAddress(id)));

/** A withdrawal: it calls nothing but Sui's own standard library and framework. Every trade, launch and claim calls another package. */
function onlyMovesCoins(bytes: Uint8Array): boolean {
  const commands = bcs.TransactionData.parse(bytes).V1!.kind.ProgrammableTransaction!.commands;
  return commands.every((command) => !command.MoveCall || SUI_PACKAGES.has(normalizeSuiAddress(command.MoveCall.package)));
}

/** Whether the bytes can run now and end by the next epoch, as every transaction we build for the app does. A signed one without that could run at any time. */
function endsSoon(bytes: Uint8Array, epoch: bigint): boolean {
  const window = bcs.TransactionData.parse(bytes).V1!.expiration.ValidDuring;
  if (!window?.minEpoch || !window.maxEpoch) return false;
  const [from, until] = [BigInt(window.minEpoch), BigInt(window.maxEpoch)];
  return from <= epoch && epoch <= until && until - from <= 1n;
}

/**
 * The iPhone app's own routes (docs/social/iphone-app-server.md). Everything
 * else it calls is a route the website already uses.
 *
 * - `session`: a verified Privy token gets the API gate's cookie, which a
 *   browser gets from a page load. It opens the gate and names nobody.
 * - `wallet`, `createWallet`: the person's Sui wallet. Making one needs a
 *   Blast Account, so a person who has not confirmed being new gets none.
 * - `sign`: passes the person's own proof for one exact transaction to Privy.
 *   It uses no key of ours, and changing a byte breaks the proof. A withdrawal
 *   is signed only once it is on record, under its digest and with the coin,
 *   amount and recipient its bytes name, so one request id can never have two
 *   signed transactions. One of another coin than USDC must also end within
 *   three minutes by Sui's clock. Nothing is sent to Sui here.
 */
export function createSocialAppRoutes(dependencies: SocialAppRoutesDependencies) {
  const { kit, gateKeys, findWallet, createWallet, privy, recordedTransfer, currentEpoch } = dependencies;
  const now = dependencies.now ?? Date.now;

  async function describe(did: string, address: string | null): Promise<AppWallet> {
    if (address === null) return { wallet: null };
    const wallet = (await privy().wallets(did, address)).find((candidate) => candidate.address === address);
    // The registered address is the account's. Never offer another one in its place.
    if (!wallet) throw new SocialRouteError("service_unavailable");
    return { wallet: { id: wallet.walletId, address, other_signers: wallet.delegated || wallet.otherSigners } };
  }

  async function checkWithdrawal(accountId: string, address: string, bytes: Uint8Array): Promise<void> {
    const recorded = await recordedTransfer(accountId, TransactionDataBuilder.getDigestFromBytes(bytes));
    const made = recorded && readWithdrawal(bytes);
    if (!made || made.recipient !== recorded.recipient || made.coinType !== recorded.coin_type || made.atoms !== BigInt(recorded.amount)) {
      throw new SocialRouteError("transfer_unrecorded");
    }
    if (!canReceive(made.recipient, address)) throw new SocialRouteError("invalid_recipient");
    // USDC without a network fee can't carry an end in minutes. Every other coin does.
    if (made.coinType === USDC_COIN_TYPE) {
      if (made.endMs !== null) throw new SocialRouteError("invalid_request");
      return;
    }
    if (made.endMs === null || made.endMs > now() + APP_LATEST_END_MS) throw new SocialRouteError("invalid_request");
    // Too late to land: the app asks for a new one.
    if (made.endMs <= now()) throw new SocialRouteError("approval_refused");
  }

  return Object.freeze({
    session: kit.route(
      { name: `POST ${APP_SESSION_PATH}`, auth: "account", bucket: "social_app_session", cache: "private" },
      async (context) => {
        privyDid(context);
        const body: AppSession = { expires_in_seconds: GATE_LIFETIME_SECONDS };
        const answer = context.json(body);
        answer.headers.append("Set-Cookie", issueGateCookie(context.request, gateKeys(), now()));
        return answer;
      },
    ),
    wallet: kit.route(
      { name: `GET ${APP_WALLET_PATH}`, auth: "account", bucket: "social_app_wallet", cache: "private" },
      async (context) => {
        const did = privyDid(context);
        return context.json(await describe(did, await findWallet(did)));
      },
    ),
    createWallet: kit.route(
      { name: `POST ${APP_WALLET_PATH}`, auth: "account", account: "required", bucket: "social_app_wallet", cache: "private" },
      async (context) => {
        const did = privyDid(context);
        let address = await findWallet(did);
        if (address === null) {
          // Two taps, or a retry before Privy lists the first wallet, name the same id: Privy makes one.
          const externalId = MAIN_WALLET_PREFIX + createHash("sha256").update(did).digest("base64url");
          const failure = await createWallet({ chainType: "sui", ownerPrivyDid: did, externalId }).then(() => null, (error: unknown) => error);
          // Read it back either way: the resolver checks the wallet's record before it registers the address.
          address = await findWallet(did);
          if (address === null) throw failure ?? new SocialRouteError("service_unavailable");
        }
        return context.json(await describe(did, address));
      },
    ),
    sign: kit.route(
      { name: `POST ${APP_WALLET_SIGN_PATH}`, auth: "account", account: "required", bucket: "social_app_wallet", cache: "private" },
      async (context) => {
        const did = privyDid(context);
        const input = await readSocialJsonWithSchema(context.request, appSignRequestSchema, APP_SIGN_BODY_BYTES);
        const remaining = input.expires_at_ms - now();
        if (remaining <= 0 || remaining > APP_PROOF_LIFETIME_MS) throw new SocialRouteError("approval_refused");
        const address = await findWallet(did);
        if (address === null) throw new SocialRouteError("blast_wallet_missing");
        let bytes: Uint8Array;
        try {
          bytes = transactionBytes(Buffer.from(input.transaction_bytes, "base64"), address);
        } catch {
          throw new SocialRouteError("invalid_request");
        }
        const epoch = await currentEpoch(context.request.signal).catch(() => { throw new SocialRouteError("service_unavailable"); });
        if (!endsSoon(bytes, epoch)) throw new SocialRouteError("invalid_request");
        if (onlyMovesCoins(bytes)) await checkWithdrawal(context.account!.account_id, address, bytes);
        try {
          const { signature } = await privy().approve({ walletId: input.wallet_id, address }, bytes, {
            expiresAtMs: input.expires_at_ms,
            signature: input.authorization_signature,
          });
          const body: AppSignResponse = { signature };
          return context.json(body);
        } catch (error) {
          if (error instanceof SigningRequestError) {
            recordMetric("social.app_sign", { outcome: "refused", reason: error.reason });
            if (error.proofRefused) throw new SocialRouteError("approval_refused");
          }
          throw error;
        }
      },
    ),
  });
}

export type SocialAppRoutes = ReturnType<typeof createSocialAppRoutes>;
