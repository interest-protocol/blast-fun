import { SuiGrpcClient } from "@mysten/sui/grpc";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { mainnetNodeUrl } from "@blast/core/modules/presale/deployment/node.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import { SUI_ADDRESS_INPUT_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { referralMonthSchema, referralPaymentAssetSchema } from "@blast/core/modules/social/referrals/contracts.ts";
import type { ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import { socialUuidSchema } from "@blast/core/modules/social/contracts/primitives.ts";
import { OperatorError } from "@blast/server/modules/mission-control/operator/errors.ts";
import { fullnodeTransferLookup } from "../coins/runtime.ts";
import type { TransferLookup } from "../coins/route.ts";
import { transferVerdict } from "../coins/transfers.ts";
import { socialOperatorCommand } from "../operator/framework.ts";

const address = z.string().regex(SUI_ADDRESS_INPUT_PATTERN).transform((value) => normalizeSuiAddress(value));
const digestSchema = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const MAX_BATCH_RECIPIENTS = 250;
const LOCK_PAYOUT = "SELECT pg_advisory_xact_lock(hashtext('social_referral_payment:' || $1))";
const batchArgs = z.tuple([
  referralMonthSchema,
  address,
  digestSchema,
  z.string().regex(/^[1-9][0-9]{0,2}$/).transform(Number)
    .pipe(z.number().int().max(MAX_BATCH_RECIPIENTS)),
]);
const paymentArgs = z.tuple([
  socialUuidSchema,
  referralMonthSchema,
  address,
  address,
  digestSchema,
  z.string().regex(/^[1-9][0-9]{0,19}$/).refine((value) => BigInt(value) <= 18_446_744_073_709_551_615n),
]);

export function referralPaymentRecord(lookup: TransferLookup) {
  return socialOperatorCommand<z.infer<typeof paymentArgs>>({
    path: ["referral", "record"],
    usage: "referral record <account-id> <YYYY-MM> <sender> <recipient> <digest> <amount-in-mist> --reason <text>",
    reasonRequired: true,
    parse: (args) => {
      const parsed = paymentArgs.safeParse(args);
      return parsed.success && parsed.data[2] !== parsed.data[3] ? parsed.data : null;
    },
    run: async ([accountId, month, sender, recipient, digest, amount], { transaction }) => {
      const date = `${month}-01`;
      const payment = { month, recipient, digest, amount_atoms: amount };
      const parameters = [accountId, date, recipient, digest, amount];
      const match = `SELECT 1 FROM social_referral_payments WHERE account_id=$1 AND month=$2
        AND recipient=$3 AND digest=$4 AND amount_atoms=$5`;
      const outcome = (recorded: boolean) => ({
        result: { ...payment, recorded },
        log: { action: "referral.record", target: `${accountId}/${month}`, before: recorded ? null : payment, after: payment },
      });

      const { rows: [period] } = await transaction.read<{ closed: boolean; already_recorded: boolean }>(
        `SELECT $2::date < date_trunc('month',now() AT TIME ZONE 'UTC') AS closed,
          EXISTS (${match}) AS already_recorded`,
        parameters,
      );
      if (period?.already_recorded) return outcome(false);
      if (!period?.closed) throw new OperatorError("OPERATOR_INPUT_INVALID");

      const receipt = await lookup.executed(digest, AbortSignal.timeout(8_000));
      if (!receipt) throw new OperatorError("OPERATOR_TARGET_NOT_FOUND");
      const executedAt = receipt.timestampMs;
      if (!executedAt || transferVerdict({ sender, recipient, coin_type: SUI_COIN_TYPE, amount }, receipt).status !== "confirmed") {
        throw new OperatorError("OPERATOR_INPUT_INVALID");
      }

      await transaction.read(LOCK_PAYOUT, [digest]);
      const { rows } = await transaction.read(
        `SELECT 1 FROM social_wallet_owners WHERE account_id=$1 AND address=$2 AND linked_at <= $3::timestamptz`,
        [accountId, recipient, new Date(executedAt)],
      );
      if (!rows.length) throw new OperatorError("OPERATOR_INPUT_INVALID");

      const { rowCount } = await transaction.write("social_referral_payments",
        `INSERT INTO social_referral_payments (account_id,month,recipient,digest,amount_atoms)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        parameters,
      );
      if (rowCount === 1) {
        await notifyPayments(transaction, month, [accountId]);
        return outcome(true);
      }
      const { rows: matched } = await transaction.read(match, parameters);
      if (!matched.length) throw new OperatorError("OPERATOR_CONFLICT");
      return outcome(false);
    },
  });
}

async function notifyPayments(
  transaction: ModuleTransaction<"social">,
  month: string,
  accounts: readonly string[],
) {
  if (!accounts.length) return;
  await transaction.write("social_notifications",
    `INSERT INTO social_notifications (account_id, kind, source_key, occurred_at_ms, data)
     SELECT recipient, 'referral_paid', 'referral_paid:' || $1::text,
       floor(extract(epoch FROM statement_timestamp()) * 1000)::bigint, jsonb_build_object('month', $1::text)
     FROM unnest($2::uuid[]) AS recipient
     ON CONFLICT (account_id, source_key) DO NOTHING`,
    [month, accounts],
  );
}

async function verifyRecordedBatch(
  transaction: ModuleTransaction<"social">,
  month: string,
  digest: string,
  byWallet: ReadonlyMap<string, ReadonlyMap<string, bigint>>,
): Promise<boolean> {
  const { rows } = await transaction.read<{
    month: string;
    recipient: string;
    amount_atoms: string;
    assets: z.infer<typeof referralPaymentAssetSchema>[] | null;
  }>(
    `SELECT to_char(month, 'YYYY-MM') AS month, recipient, amount_atoms::text, assets
     FROM social_referral_payments WHERE digest = $1`,
    [digest],
  );
  if (!rows.length) return false;
  if (rows.length !== byWallet.size) throw new OperatorError("OPERATOR_CONFLICT");

  for (const payment of rows) {
    const expected = byWallet.get(payment.recipient);
    const paid = payment.assets ?? [{ coin_type: SUI_COIN_TYPE, amount_atoms: payment.amount_atoms }];
    if (
      payment.month !== month || !expected || expected.size !== paid.length ||
      paid.some(({ coin_type, amount_atoms }) => expected.get(coin_type)?.toString() !== amount_atoms)
    ) throw new OperatorError("OPERATOR_CONFLICT");
  }
  return true;
}

export function referralPaymentBatch(lookup: TransferLookup) {
  return socialOperatorCommand<z.infer<typeof batchArgs>>({
    path: ["referral", "record-batch"],
    usage: "referral record-batch <YYYY-MM> <sender> <digest> <recipient-count> --reason <reason>",
    reasonRequired: true,
    parse: (args) => {
      const parsed = batchArgs.safeParse(args);
      return parsed.success ? parsed.data : null;
    },
    run: async ([month, sender, digest, count], { transaction }) => {
      const date = `${month}-01`;
      const { rows: [period] } = await transaction.read<{ closed: boolean }>(
        "SELECT $1::date < date_trunc('month',now() AT TIME ZONE 'UTC') AS closed",
        [date],
      );
      if (!period?.closed) throw new OperatorError("OPERATOR_INPUT_INVALID");
      const receipt = await lookup.executed(digest, AbortSignal.timeout(8_000));
      if (!receipt) throw new OperatorError("OPERATOR_TARGET_NOT_FOUND");
      const executedAt = receipt.timestampMs;
      if (!receipt.success || normalizeSuiAddress(receipt.sender) !== sender || !executedAt) {
        throw new OperatorError("OPERATOR_INPUT_INVALID");
      }

      const byWallet = new Map<string, Map<string, bigint>>();
      const coinTypes = new Set<string>();
      for (const change of receipt.balanceChanges) {
        const recipient = normalizeSuiAddress(change.address);
        const amount = BigInt(change.amount);
        if (recipient === sender || amount === 0n) continue;
        if (amount < 0n) throw new OperatorError("OPERATOR_INPUT_INVALID");
        const coin = normalizeStructTag(change.coinType);
        const assets = byWallet.get(recipient) ?? new Map<string, bigint>();
        assets.set(coin, (assets.get(coin) ?? 0n) + amount);
        byWallet.set(recipient, assets);
        coinTypes.add(coin);
      }
      if (byWallet.size !== count || coinTypes.size > 8) throw new OperatorError("OPERATOR_INPUT_INVALID");
      await transaction.read(LOCK_PAYOUT, [digest]);
      const outcome = (recorded: number) => {
        const result = { month, digest, recipients: count, recorded };
        return { result, log: { action: "referral.record-batch", target: `${month}/${digest}`, before: null, after: result } };
      };
      if (await verifyRecordedBatch(transaction, month, digest, byWallet)) return outcome(0);

      const { rows: owners } = await transaction.read<{ address: string; account_id: string }>(
        `SELECT w.address, w.account_id FROM social_wallet_owners w JOIN social_accounts a USING (account_id)
         WHERE w.address = ANY($1::text[]) AND a.deleted_at IS NULL AND w.linked_at <= $2::timestamptz`,
        [[...byWallet.keys()], new Date(executedAt)],
      );
      if (owners.length !== count || new Set(owners.map(({ account_id }) => account_id)).size !== count) {
        throw new OperatorError("OPERATOR_INPUT_INVALID");
      }
      const { rows: coins } = await transaction.read<{ coin_type: string; symbol: string; decimals: number }>(
        `SELECT coin_type, symbol, decimals::int FROM chain_read_v1.coin_metadata
         WHERE coin_type = ANY($1::text[]) AND symbol IS NOT NULL AND decimals IS NOT NULL`,
        [[...coinTypes]],
      );
      const metadata = new Map(coins.map((coin) => [coin.coin_type, coin]));
      const payments = owners.map(({ account_id, address: recipient }) => {
        const walletAssets = byWallet.get(recipient);
        if (!walletAssets) throw new OperatorError("OPERATOR_INPUT_INVALID");
        const assets = [...walletAssets].sort(([first], [second]) => first.localeCompare(second)).map(([coin, amount]) => {
          const info = metadata.get(coin);
          const parsed = referralPaymentAssetSchema.safeParse({ ...info, amount_atoms: amount.toString() });
          if (!parsed.success) throw new OperatorError("OPERATOR_INPUT_INVALID");
          return parsed.data;
        });
        return { account_id, recipient, assets, amount_atoms: (walletAssets.get(SUI_COIN_TYPE) ?? 0n).toString() };
      });
      const args = [date, digest, JSON.stringify(payments)];
      const input = `jsonb_to_recordset($3::jsonb) AS p(account_id uuid, recipient text, assets jsonb, amount_atoms numeric)`;
      const { rows: inserted } = await transaction.write<{ account_id: string }>("social_referral_payments",
        `INSERT INTO social_referral_payments (account_id, month, amount_atoms, digest, recipient, assets)
         SELECT p.account_id, $1::date, p.amount_atoms, $2, p.recipient, p.assets FROM ${input}
         ON CONFLICT DO NOTHING
         RETURNING account_id`,
        args,
      );
      if (inserted.length !== count) throw new OperatorError("OPERATOR_CONFLICT");
      await notifyPayments(transaction, month, inserted.map(({ account_id }) => account_id));
      return outcome(inserted.length);
    },
  });
}

const payoutLookup = fullnodeTransferLookup(() => {
  const baseUrl = mainnetNodeUrl(process.env);
  if (!baseUrl) throw new OperatorError("OPERATOR_UNAVAILABLE");
  return new SuiGrpcClient({ network: "mainnet", baseUrl, format: "text", fetch: boundedFetch(8_000) });
});
export const REFERRAL_PAYMENT_RECORD = referralPaymentRecord(payoutLookup);
export const REFERRAL_PAYMENT_BATCH = referralPaymentBatch(payoutLookup);
