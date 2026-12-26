import { liveCoinSql, visibleSaleSql } from "@blast/core/modules/social/read-model/test-markets.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import type { ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import { getSocialConfig } from "@blast/core/modules/social/config/reader.ts";
import { HISTORY_API, HISTORY_LIMIT, writeHistorySchema, type HistoryAction, type HistoryLike, type Visit } from "@blast/core/modules/social/contracts/history.ts";
import { visibleLikedEntries } from "@blast/core/modules/social/read-model/entries.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { lockSocialAccount } from "../accounts/lookup.ts";
import { toItems } from "../items/index.ts";
import { readSocialJsonWithSchema, type SocialRouteKit } from "../route-kit/route.ts";
import { sharedSocialRouteKit } from "../route-kit/shared-runtime.ts";

type Social = ModuleTransaction<"social">;

// Check both keys independently. Saved visits can predate indexing or graduation.
const visibleVisit = (key: string, visit: string) =>
  `(${liveCoinSql(key)} AND ${visibleSaleSql(visit + "->>'presaleId'")})`;

export async function changeHistory(db: Social, owner: string, change: HistoryAction) {
  await lockSocialAccount(db, owner);
  if (change.action !== "visit") {
    await db.write("social_history", `DELETE FROM social_history WHERE account_id = $1
      AND ($2::text IS NULL OR identity_key = $2)`, [owner, change.action === "clear" ? null : change.key]);
    return;
  }
  const { visit } = change;
  const category = visit.kind === "coin" ? "coins" : "wallets";
  await db.write("social_history", `INSERT INTO social_history (account_id, category, identity_key, visit)
    SELECT $1::uuid, $2::text, $3::text, $4::jsonb
    WHERE $2::text <> 'coins' OR ${visibleVisit("$3::text", "$4::jsonb")}
    ON CONFLICT (account_id, identity_key)
    DO UPDATE SET visit = EXCLUDED.visit, visited_at = EXCLUDED.visited_at`,
    [owner, category, visit.key, JSON.stringify(visit)]);
  await db.write("social_history", `DELETE FROM social_history WHERE account_id = $1 AND identity_key IN (
    SELECT identity_key FROM social_history WHERE account_id = $1 AND category = $2
    ORDER BY (category <> 'coins' OR ${visibleVisit("identity_key", "visit")}) DESC,
      visited_at DESC, identity_key OFFSET $3)`, [owner, category, HISTORY_LIMIT]);
}

export async function readHistory(db: Social, owner: string) {
  const result = await db.read<{ visit: Visit; at: string }>(
    `SELECT visit, floor(extract(epoch FROM visited_at) * 1000)::bigint AS at
     FROM social_history WHERE account_id = $1
       AND (category <> 'coins' OR ${visibleVisit("identity_key", "visit")})
     ORDER BY visited_at DESC, identity_key LIMIT $2`, [owner, HISTORY_LIMIT * 2]);
  return result.rows.map(row => ({ visit: row.visit, at: Number(row.at) }));
}

export async function readLikes(db: Social, owner: string, hidden: readonly string[],
  config: Awaited<ReturnType<typeof getSocialConfig>>, artwork: boolean): Promise<HistoryLike[]> {
  const result = await db.read<{ entry_id: string; at: string }>(
    `SELECT entry_id, floor(extract(epoch FROM created_at) * 1000)::bigint AS at FROM social_reactions
      WHERE account_id = $1 AND reaction = 'rocket' AND entry_id NOT LIKE 't:%' ORDER BY created_at DESC, entry_id LIMIT $2`, [owner, HISTORY_LIMIT]);
  const entries = await visibleLikedEntries(db, result.rows.map(row => row.entry_id), {
    bigCommitUsd: config.big_commit_usd, bigTradeUsd: config.big_trade_usd,
  });
  const items = await toItems(db, entries.filter(entry => !hidden.includes(entry.kind)), { config, nowMs: Date.now() });
  const byId = new Map(items.map(item => [item.entry_id, item]));
  return result.rows.flatMap(row => {
    const item = byId.get(row.entry_id);
    if (!item) return [];
    return [{ id: row.entry_id, at: Number(row.at), author: item.actor?.type === "account" ? item.actor.callsign : null,
      ...(artwork && item.presale ? { artwork: {
        presaleId: item.presale.presale_id, coinType: item.presale.coin_type ?? null, iconUrl: item.presale.icon_url || null,
      } } : {}),
      symbol: item.presale?.symbol ?? null, text: item.why?.text ?? item.kind.replaceAll("_", " ") }];
  });
}

export function createHistoryRoutes(kit: SocialRouteKit) {
  const spec = { auth: "account", account: "required", bucket: "social_read", cache: "private" } as const;
  return {
    list: kit.route({ ...spec, name: "GET " + HISTORY_API }, async context => {
      const owner = context.account!.account_id;
      const records = await context.transaction(db => readHistory(db, owner), { label: "social.history" });
      return context.json({ owner, records });
    }),
    likes: kit.route({ ...spec, name: "GET " + HISTORY_API + "/likes" }, async context => {
      const owner = context.account!.account_id;
      const config = await getSocialConfig();
      // Older clients strictly validate the original response shape.
      const artwork = new URL(context.request.url).searchParams.get("artwork") === "1";
      const likes = await context.transaction(db => readLikes(db, owner, context.hiddenKinds, config, artwork), { label: "social.history.likes" });
      return context.json({ owner, likes });
    }),
    write: kit.route({ ...spec, bucket: "social_watchlist", name: "POST " + HISTORY_API }, async context => {
      const owner = context.account!.account_id;
      const body = await readSocialJsonWithSchema(context.request, writeHistorySchema, 4096);
      if (body.owner !== owner) throw new SocialRouteError("invalid_request");
      await context.transaction(db => changeHistory(db, owner, body.change), { label: "social.history.write" });
      return context.json({ saved: true });
    }),
  };
}

export function socialHistoryRoutes() {
  return processSingleton("social.history-routes", () => createHistoryRoutes(sharedSocialRouteKit()));
}
