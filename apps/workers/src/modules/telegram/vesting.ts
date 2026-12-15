import { accepts } from "./qsui.ts";
import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import type { VestingTerms } from "@blast/core/modules/vesting/model.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { logoUrl, type Post } from "./events.ts";
import type { Config } from "./queue.ts";
import type { Tx } from "./collect.ts";

export type Lock = {
  amount: string; display: string; term: string; timing: string;
  plan: string; finalMs: string; dev: boolean; cancelable: boolean;
};

type Creation = {
  id: string; launch: string; symbol: string | null; logo: string | null;
  coin: string; decimals: number | null; total: string; ms: string; digest: string;
  terms: VestingTerms; creator: string; launcher: string | null; sale_creator: string | null; cancelable: boolean; presale: boolean;
};

function stamp(ms: bigint) {
  if (ms > 8640000000000000n) return { day: "See schedule", time: ms + " ms since epoch" };
  const date = new Date(Number(ms));
  const day = date.toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
  const clock = date.toISOString().split("T")[1]!.replace(/(:00)?\.000Z$/, "").replace(/Z$/, "");
  return { day, time: day + " · " + clock + " UTC" };
}

function schedule(terms: VestingTerms) {
  if (terms.kind === "linear") {
    const start = BigInt(terms.start_ms);
    const finalMs = String(start + BigInt(terms.period_ms) * BigInt(terms.periods));
    const end = stamp(BigInt(finalMs));
    const cliff = BigInt(terms.cliff_ms);
    const plan = terms.period_ms === "1" ? "Linear" : "Stepped";
    const step = plan === "Stepped" ? "\n" + BigInt(terms.periods) + " periods" : "";
    return { plan, finalMs, term: end.day, timing: "Starts " + stamp(start).time +
      (cliff ? "\nCliff " + stamp(start + cliff).time : "") + "\nEnds " + end.time + step };
  }
  const points = terms.checkpoints;
  if (!points?.length) return;
  const finalMs = points.at(-1)!.timestamp_ms;
  const last = stamp(BigInt(finalMs));
  if (points.length === 1) return { finalMs, plan: "Single unlock", term: last.day, timing: "100% unlocks on " + last.time };
  return { finalMs, plan: points.length + " releases", term: last.day,
    timing: "First " + stamp(BigInt(points[0]!.timestamp_ms)).time + "\nLast " + last.time };
}

export function vestingPost(row: Creation, host?: string): Post | undefined {
  const d = row.decimals;
  if (!SUI_OBJECT_ID_PATTERN.test(row.id) || !SUI_OBJECT_ID_PATTERN.test(row.launch) ||
      d == null || !Number.isInteger(d) || d < 0 || d > 38 || !/^\d+$/.test(row.total)) return;
  const release = schedule(row.terms);
  if (!release) return;
  const scale = 10n ** BigInt(d);
  const atoms = BigInt(row.total);
  const fraction = (atoms % scale).toString().padStart(d, "0").replace(/0+$/, "");
  const amount = (atoms / scale).toLocaleString("en-US") + (fraction ? "." + fraction : "");
  const value = Number(atoms) / Number(scale);
  const display = value < .0001 ? value.toExponential(2) : value.toLocaleString("en-US", { notation: "compact", maximumSignificantDigits: 4 });
  return { kind: "vesting", source: "vesting:" + row.id, launch: row.launch, coinType: row.coin,
    presale: row.presale, digest: row.digest, logo: logoUrl(row.logo, host), ms: Number(row.ms),
    symbol: row.symbol && /^[A-Za-z0-9_]{1,16}$/.test(row.symbol) ? "$" + row.symbol : row.launch.slice(0, 8),
    lock: { ...release, amount, display, dev: row.creator === (row.presale ? row.sale_creator : row.launcher), cancelable: row.cancelable } };
}

// One row per funded schedule. Claims, cancellations and closes never create a second post.
// Keep a separate cursor: vesting and market can commit at different speeds.
export async function collectLocks(tx: Tx, config: Config, start: string | null, market: number) {
  const { rows: [cut] } = await tx.read<{ cp: string; first: string }>(
    `SELECT checkpoint::text cp, first_checkpoint::text AS first FROM chain_read_v1.projection_coverage
     WHERE pipeline='vesting' AND network='mainnet' AND fault_checkpoint IS NULL AND checkpoint IS NOT NULL AND first_checkpoint IS NOT NULL`);
  if (!cut) return false;
  const high = Math.min(market, Number(cut.cp));
  const from = start == null ? high : Number(start);
  if (high < from || from < Number(cut.first) - 1) return false;
  const end = Math.min(high, from + 128);
  const rows = end === from ? [] : (await tx.read<Creation>(
    `SELECT s.schedule_id id,s.created_timestamp_ms::text ms,s.created_digest digest,s.coin_type coin,
      s.total::text total,s.coin_decimals decimals,s.coin_symbol symbol,s.coin_icon_url logo,
      s.terms || jsonb_build_object('kind',s.kind) terms,s.cancel_cap_id IS NOT NULL cancelable,
      s.creator,c.launcher,sale.creator AS sale_creator,m.id launch,m.presale
     FROM chain_read_v1.utility_vesting_schedules s
     LEFT JOIN chain_read_v1.coins c ON c.coin_type=s.coin_type
     JOIN LATERAL (
       SELECT min(id) id,bool_or(presale) presale FROM (
         SELECT pool_id id,false presale FROM chain_read_v1.pools
          WHERE venue='blast_curve' AND coin_type=s.coin_type AND created_checkpoint<=s.created_checkpoint
         UNION ALL
         SELECT origin_id,true FROM chain_read_v1.vaults WHERE origin_kind='presale'
          AND quote_type <> ALL($3::text[]) AND meme_type=s.coin_type AND created_checkpoint<=s.created_checkpoint
       ) candidates HAVING count(*)=1
     ) m ON true
     LEFT JOIN chain_read_v1.presales sale ON m.presale AND sale.presale_id=m.id AND sale.sale_token=s.coin_type
     WHERE s.created_checkpoint>$1 AND s.created_checkpoint<=$2 AND s.status='active'
       AND s.released=0 AND s.refunded=0 ORDER BY s.created_checkpoint,s.schedule_id`, [from, end, TEST_SUI_COIN_TYPES])).rows;
  const posts = rows.map(row => vestingPost(row, config.logoHost)).filter(p => p !== undefined).filter(post => accepts(config.feed, post));
  if (posts.length) await tx.write("telegram_posts", `INSERT INTO telegram_posts(feed,source,launch,event_ms,priority,post)
    SELECT $1,p->>'source',p->>'launch',(p->>'ms')::bigint,0,p FROM jsonb_array_elements($2::jsonb) p
    ON CONFLICT (feed,source) DO NOTHING`, [config.feed, JSON.stringify(posts)]);
  if (start == null || end !== from) await tx.write("telegram_feeds",
    "UPDATE telegram_feeds SET vesting_checkpoint=$2 WHERE feed=$1", [config.feed, end]);
  return true;
}
