import { createHash } from "node:crypto";
import { isValidTransactionDigest } from "@mysten/sui/utils";
import type { Pool } from "pg";
import { z } from "zod";

import { autocommitRead, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { socialRequestIdSchema } from "@blast/core/modules/social/contracts/primitives.ts";
import {
  autoTerms, enrollment, isAutoAmount, legacyAmount, legacySlippageBps, policyName, sameTerms, type AutoConfig,
} from "./auto-config.ts";
import type { TelegramConfig } from "./config.ts";
import type { OwnerBuyIntent } from "./owner-buy.ts";
import type { TelegramLink } from "./store.ts";
import { GRANT, projectionKeys, VERIFIED } from "./wallet/projection.ts";

const table = "social_telegram_owner_buy";
const address = z.string().regex(/^0x[0-9a-f]{64}$/);
const amount = z.string().regex(/^[0-9]{1,20}(?:[.][0-9]{1,10})?$/).refine((value) => Number(value) > 0);
const intentSchema = z.strictObject({
  id: socialRequestIdSchema,
  approved: z.literal(true),
  launchId: address,
  coinType: z.string(),
  walletId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).refine((value) => !value.startsWith("ai-")),
  walletAddress: address,
  mainAddress: address,
  amount: z.string(),
  slippageBps: z.int(),
  terms: autoTerms.optional(),
  output: amount,
  minimum: amount,
  expiresAtMs: z.number().int().positive(),
}).refine((order) => order.terms
  ? isAutoAmount(order.amount, order.terms.maxAmount) && order.slippageBps === order.terms.slippageBps
  : order.amount === legacyAmount && order.slippageBps === legacySlippageBps,
);

type Target = NonNullable<TelegramConfig["ownerBuy"]>;
const hash = (value: string) => createHash("sha256").update(value).digest();

// The request commits to the policy before preparing the transaction.
// Keep a fingerprint for receipt checks after the signer rotates.
function fingerprint(grant: AutoConfig) {
  return hash(JSON.stringify([grant.policyId, policyName(grant)])).toString("hex");
}

function policyScope(target: Target, terms: z.infer<typeof autoTerms>, policyHash: string) {
  return hash([
    terms.repeat === true ? "sui:mainnet:owner-auto:v3:repeat=true" : "sui:mainnet:owner-auto:v2",
    policyHash, target.launchId, target.coinType,
    terms.maxAmount, terms.maxFeeBps, terms.slippageBps, terms.gasBudgetMist,
  ].join(":"));
}

const proof = "social_telegram_links l JOIN social_telegram_wallet_projection p USING (grant_id)";
const authorized = `${GRANT} AND ${VERIFIED}
  AND p.owner_hash = sha256(convert_to($6::text, 'UTF8'))
  AND p.verified_at <= clock_timestamp()
  AND p.verified_at > clock_timestamp() - interval '5 minutes'`;
const unused = `NOT EXISTS (SELECT 1 FROM ${table} s
  WHERE s.account_id = l.account_id AND s.phase = 'submitted')`;
const sameOwner = `r.account_id = l.account_id AND r.bot_id = l.bot_id AND r.grant_id = l.grant_id
  AND r.owner_hash = p.owner_hash AND r.wallet_address = p.address`;
const match = `${sameOwner} AND r.target_hash = $7`;
const latest = `r.phase = 'requested' AND r.created_at <= clock_timestamp()
  AND r.created_at > clock_timestamp() - interval '10 minutes'
  AND NOT EXISTS (SELECT 1 FROM ${table} n WHERE n.grant_id = r.grant_id
    AND n.phase = 'requested' AND n.update_id > r.update_id AND n.created_at > clock_timestamp() - interval '10 minutes')
  AND NOT EXISTS (SELECT 1 FROM ${table} s WHERE s.id = r.id AND s.phase = 'submitted')`;
const preparedHistory = `FROM ${proof} JOIN ${table} r ON ${sameOwner}
  JOIN ${table} b ON b.id = r.id AND b.phase = 'prepared' AND b.account_id = r.account_id
    AND b.grant_id = r.grant_id AND b.bot_id = r.bot_id AND b.wallet_address = r.wallet_address
    AND b.owner_hash = r.owner_hash AND b.target_hash = r.target_hash`;
const preparedOwner = `${authorized} AND r.phase = 'requested' AND b.intent->>'mainAddress' = l.address`;
const preparedRows = `${preparedHistory} WHERE ${preparedOwner} AND r.target_hash = $7`;
const live = `${latest} AND r.id = $8 AND b.created_at <= clock_timestamp()
  AND b.created_at > clock_timestamp() - interval '60 seconds'
  AND (b.intent->>'expiresAtMs')::bigint > extract(epoch FROM clock_timestamp()) * 1000
  AND b.intent->>'launchId' = $9 AND b.intent->>'coinType' = $10
  AND b.intent @> $11::jsonb
  AND (b.intent->'terms') IS NOT DISTINCT FROM ($11::jsonb->'terms')
  AND (b.intent->'policyHash') IS NOT DISTINCT FROM ($11::jsonb->'policyHash')`;

type Prepared = { intent: OwnerBuyIntent; digest: string };

export function createOwnerBuyStore(
  pool: Pool,
  botId: string,
  config: TelegramConfig,
  auto?: AutoConfig,
) {
  const target = config.ownerBuy;
  const isAuto = auto !== undefined;
  const grant = isAuto ? enrollment.safeParse(auto).data : undefined;
  const terms = grant?.terms;
  // Only an explicitly recurring grant can bypass the account-wide limit.
  // Every request, including a recurring one, is still single-use.
  const available = terms?.repeat === true ? "TRUE" : unused;
  const requested = `FROM ${proof} JOIN ${table} r ON ${match}
    WHERE ${authorized} AND ${latest} AND ${available}
      AND NOT EXISTS (SELECT 1 FROM ${table} b WHERE b.id = r.id AND b.phase = 'prepared')`;
  const policyHash = grant && terms ? fingerprint(grant) : undefined;
  const webHash = target && hash(JSON.stringify([target.launchId, target.coinType]));
  const legacyHash = target?.coinType.endsWith("::BLASTY")
    ? hash(`sui:mainnet:owner-auto:${legacyAmount}:${target.launchId}:${target.coinType}`)
    : null;
  const targetHash = target && terms && policyHash
    ? policyScope(target, terms, policyHash)
    : isAuto ? legacyHash : webHash;
  const requirements = JSON.stringify(terms
    ? { terms, policyHash, slippageBps: terms.slippageBps, walletAddress: grant?.address }
    : { amount: legacyAmount, slippageBps: legacySlippageBps, walletAddress: grant?.address });

  function ownerKeys(link: TelegramLink) {
    if (!target || !config.ownerDid || config.clientId !== botId || config.ownerAccountId !== link.accountId)
      return null;
    return [...projectionKeys(botId, link), config.ownerDid];
  }

  function keys(link: TelegramLink) {
    if (!target || !targetHash) return null;
    if (isAuto && (!grant || grant.launchId !== target.launchId || grant.coinType !== target.coinType ||
        (grant.expiresAtMs !== null && grant.expiresAtMs <= Date.now()) || grant.grantHash !== hash(link.grantId).toString("hex"))) return null;
    const params = ownerKeys(link);
    return params && [...params, targetHash];
  }

  // Acquire the same link lock as revocation and wallet refresh. Recheck
  // ownership and deadlines in the write statement after any lock wait.
  async function appendReturningId(link: TelegramLink, sql: string, values: readonly unknown[]) {
    const params = keys(link);
    if (!params) return null;
    return withTransaction(pool, async (tx) => {
      const db = tx.forModule("social");
      const locked = await db.read(
        `SELECT 1 FROM social_telegram_links l WHERE ${GRANT} FOR UPDATE OF l`,
        projectionKeys(botId, link),
      );
      if (!locked.rowCount) return null;
      const result = await db.write<{ id: string }>(
        table, `${sql} ON CONFLICT DO NOTHING RETURNING id`, [...params, ...values],
      );
      return result.rows[0] ?? null;
    });
  }

  async function append(link: TelegramLink, sql: string, values: readonly unknown[]) {
    return (await appendReturningId(link, sql, values)) !== null;
  }

  async function insertRequest(link: TelegramLink, updateId: number, walletAddress: string | null) {
    if (!Number.isSafeInteger(updateId) || updateId < 0) return null;
    return appendReturningId(link, `INSERT INTO ${table}
        (account_id, id, phase, bot_id, grant_id, owner_hash, target_hash, wallet_address, update_id)
      SELECT l.account_id, gen_random_uuid(), 'requested', l.bot_id, l.grant_id, p.owner_hash, $7, p.address, $8
      FROM ${proof} WHERE ${authorized} AND ${available}
        AND ($9::text IS NULL OR p.address = $9)
        AND NOT EXISTS (SELECT 1 FROM ${table} n WHERE n.grant_id = l.grant_id
          AND n.phase = 'requested' AND n.update_id >= $8 AND n.created_at > clock_timestamp() - interval '10 minutes')`,
      [updateId, walletAddress]);
  }

  async function request(link: TelegramLink, updateId: number) {
    if (isAuto) return false;
    return (await insertRequest(link, updateId, null)) !== null;
  }

  async function requestForAuto(link: TelegramLink, updateId: number, walletAddress: string) {
    if (!grant || walletAddress !== grant.address || !address.safeParse(walletAddress).success) return null;
    // A newer Telegram message can arrive immediately after the insert.
    // Only the ID returned by this write belongs to this authorization.
    return insertRequest(link, updateId, walletAddress);
  }

  async function pending(link: TelegramLink) {
    if (isAuto) return null;
    const params = keys(link);
    if (!params) return null;
    const result = await autocommitRead<{ id: string }>(pool, "social", `SELECT r.id ${requested}`, params);
    return result.rows[0] ?? null;
  }

  async function prepare(link: TelegramLink, intent: OwnerBuyIntent, digest: string) {
    const parsed = intentSchema.safeParse(intent);
    if (!parsed.success || !target || !isValidTransactionDigest(digest)) return false;
    const order = parsed.data;
    if (grant && (order.walletAddress !== grant.address || (grant.expiresAtMs !== null && order.expiresAtMs > grant.expiresAtMs))) return false;
    if (!sameTerms(order.terms, terms) || order.mainAddress !== link.address ||
        order.launchId !== target.launchId || order.coinType !== target.coinType)
      return false;
    return append(link, `INSERT INTO ${table}
        (account_id, id, phase, bot_id, grant_id, owner_hash, target_hash, wallet_address, intent, digest)
      SELECT r.account_id, r.id, 'prepared', r.bot_id, r.grant_id, r.owner_hash, r.target_hash, r.wallet_address, $10::jsonb, $11
      ${requested} AND r.id = $8 AND r.wallet_address = $9
        AND $12::bigint > extract(epoch FROM clock_timestamp()) * 1000
        AND $12::bigint <= extract(epoch FROM clock_timestamp()) * 1000 + 60000`,
      [order.id, order.walletAddress, JSON.stringify({ ...order, policyHash }), digest, order.expiresAtMs]);
  }

  async function prepared(link: TelegramLink, id: string) {
    const params = keys(link);
    if (!params || !target || !socialRequestIdSchema.safeParse(id).success) return null;
    const result = await autocommitRead<Prepared>(pool, "social",
      `SELECT b.intent - 'policyHash' AS intent, b.digest ${preparedRows} AND ${live} AND ${available}`,
      [...params, id, target.launchId, target.coinType, requirements]);
    return result.rows[0] ?? null;
  }

  async function claim(link: TelegramLink, id: string, digest: string, sessionDeadline: number) {
    if (!Number.isSafeInteger(sessionDeadline) || Date.now() >= sessionDeadline) return false;
    if (!target || !socialRequestIdSchema.safeParse(id).success || !isValidTransactionDigest(digest)) return false;
    const deadline = grant?.expiresAtMs ? Math.min(grant.expiresAtMs, sessionDeadline) : sessionDeadline;
    return append(link, `INSERT INTO ${table}
        (account_id, id, phase, bot_id, grant_id, owner_hash, target_hash, wallet_address, digest)
      SELECT r.account_id, r.id, 'submitted', r.bot_id, r.grant_id, r.owner_hash, r.target_hash, r.wallet_address, b.digest
      ${preparedRows} AND ${live} AND ${available} AND b.digest = $12
        AND $13::bigint > extract(epoch FROM clock_timestamp()) * 1000`,
      [id, target.launchId, target.coinType, requirements, digest, deadline]);
  }

  // Recovery may span old enrollments, but only on the same live grant.
  // A named receipt must never fall back to the latest submission.
  async function submitted(link: TelegramLink, digest?: string) {
    const params = ownerKeys(link);
    if (!params || !target) return null;
    const result = await autocommitRead<Prepared & { scope: Buffer; policy: unknown }>(pool, "social",
      `SELECT b.intent - 'policyHash' AS intent, b.digest, b.target_hash AS scope, b.intent->'policyHash' AS policy
       ${preparedHistory}
       JOIN ${table} s ON s.phase = 'submitted' AND s.account_id = r.account_id
         AND s.id = r.id AND s.digest = b.digest AND s.grant_id = r.grant_id AND s.bot_id = r.bot_id
         AND s.owner_hash = r.owner_hash AND s.wallet_address = r.wallet_address AND s.target_hash = r.target_hash
       WHERE ${preparedOwner} AND b.intent->>'id' = r.id::text AND b.intent->>'walletAddress' = p.address
         ${digest === undefined ? "" : "AND s.digest = $7"}
       ORDER BY s.created_at DESC, s.id DESC LIMIT 1`, digest === undefined ? params : [...params, digest]);
    const entry = result.rows[0];
    if (!entry || !isValidTransactionDigest(entry.digest)) return null;
    const intent = intentSchema.safeParse(entry.intent).data;
    if (!intent || intent.launchId !== target.launchId || intent.coinType !== target.coinType) return null;
    if (intent.terms) {
      if (typeof entry.policy !== "string" || !/^[0-9a-f]{64}$/.test(entry.policy) ||
          !policyScope(target, intent.terms, entry.policy).equals(entry.scope)) return null;
    } else if (entry.policy !== null || (!webHash?.equals(entry.scope) && !legacyHash?.equals(entry.scope))) {
      return null;
    }
    return { intent, digest: entry.digest, capped: intent.terms !== undefined };
  }

  async function receipt(link: TelegramLink, digest: string) {
    if (!isValidTransactionDigest(digest)) return null;
    const entry = await submitted(link, digest);
    return entry?.digest === digest ? entry : null;
  }

  // This eligibility probe may run before the worker refreshes the projection.
  async function canRequestAuto(link: TelegramLink) {
    if (!grant || !keys(link)) return false;
    const result = await autocommitRead(pool, "social",
      `SELECT 1 FROM social_telegram_links l WHERE ${GRANT} AND ${available}`,
      projectionKeys(botId, link),
    );
    return result.rowCount === 1;
  }

  async function submittedDigest(link: TelegramLink) {
    return (await submitted(link))?.digest ?? null;
  }

  return { request, canRequestAuto, requestForAuto, pending, prepare, prepared, claim, receipt, submittedDigest };
}
