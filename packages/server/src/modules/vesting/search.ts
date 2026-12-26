import { DEVELOPER, DEVELOPER_JOINS } from "./developer.ts";
import { isValidStructTag, isValidSuiAddress, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader, type ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { PublicVesting } from "@blast/core/modules/vesting/model.ts";
import { VestingReadError } from "@blast/core/modules/vesting/errors.ts";
import { publicReadCache } from "../public-reads/shared-runtime.ts";
import { COVERED, VESTING_READY } from "./coverage.ts";
import { COLUMNS } from "./read.ts";

const PAGE_SIZE = 50;
const FILTERS = {
  all: "TRUE",
  address: "(s.beneficiary=$1 OR s.creator=$1 OR s.schedule_id=$1)",
  type: "s.coin_type IN ($1,$2)",
  ticker: "upper(s.coin_symbol)=upper($1)",
};
type Search = { by: keyof typeof FILTERS; value: string; after: string };
type Row = PublicVesting & { developer: string | null };

export function parseSearch(params: URLSearchParams): Search | null {
  const value = params.get("q")?.trim() ?? "";
  const cursor = params.get("after") ?? "";
  if (cursor && !isValidSuiAddress(cursor)) return null;
  const after = cursor ? normalizeSuiAddress(cursor) : "";
  if (params.has("browse")) {
    if (params.has("q") || params.getAll("browse").length !== 1 || params.get("browse") !== "1") return null;
    return { by: "all", value: "", after };
  }
  if (isValidSuiAddress(String(value))) return { by: "address", value: normalizeSuiAddress(value), after };
  if (/^\$?[\p{L}\p{N}_.-]{1,48}$/u.test(value) && !/^0x/i.test(value))
    return { by: "ticker", value: value.replace(/^\$/, ""), after };
  if (value.length > 512 || !/^0x[\da-fA-F]{1,64}::\w+::\w+/.test(value) || !isValidStructTag(value)) return null;
  try {
    return { by: "type", value: normalizeStructTag(value), after };
  } catch {
    return null;
  }
}

/** Only chain identities leave this read. No lookup of people, linked wallets or private account data. */
export async function searchPage(db: ReadableDatabase, { by, value, after }: Search, projection: "full" | "balances" = "full") {
  // The scanner only reads public balances. Its reader cannot access private launch drafts.
  const developer = projection === "full" ? DEVELOPER : "NULL::text";
  const joins = projection === "full" ? DEVELOPER_JOINS : "";
  const ready = await db.read<{ ready: boolean }>(`SELECT ${VESTING_READY} AS ready`);
  if (!ready.rows[0]?.ready) throw new VestingReadError("index_unavailable");
  const args = by === "all" ? [] : by === "type" ? [value, value.replace(/^0x0+(?=[0-9a-f])/, "0x")] : [value];
  args.push(after);
  const { rows } = await db.read<Row>(
    `SELECT ${COLUMNS}, ${developer} AS developer
     FROM chain_read_v1.utility_vesting_schedules s
     ${joins}
     WHERE ${FILTERS[by]} AND s.schedule_id > $${args.length} AND ${COVERED}
     ORDER BY s.schedule_id LIMIT ${PAGE_SIZE + 1}`, args,
  );
  const schedules = rows.slice(0, PAGE_SIZE);
  const next = rows.length > PAGE_SIZE ? schedules[PAGE_SIZE - 1]!.schedule_id : null;
  if (by !== "type" || after || !next) return { schedules, next };
  // The coin page must not infer the developer's role or a total from just the first page.
  const aggregate = await db.read<{ made: boolean; receives: boolean; remaining: string }>(
    `SELECT coalesce(bool_or(${developer}=s.creator), false) AS made,
            coalesce(bool_or(${developer}=s.beneficiary), false) AS receives,
            coalesce(sum(s.total-s.released),0)::text AS remaining
       FROM chain_read_v1.utility_vesting_schedules s
       ${joins}
      WHERE ${FILTERS.type} AND s.status='active' AND s.released<s.total AND ${COVERED}`,
    args.slice(0, 2),
  );
  return { schedules, next, aggregate: aggregate.rows[0] };
}

export async function searchSchedules(request: Request) {
  const search = parseSearch(new URL(request.url).searchParams);
  const headers = { "Cache-Control": "no-store" };
  if (!search) return Response.json({ error: { code: "invalid_parameter" } }, { status: 400, headers });
  try {
    const page = await publicReadCache("social")(
      JSON.stringify(["vesting-v2", search]),
      () => searchPage(autocommitReader(primaryPool(), "social"), search),
      10_000,
    );
    return Response.json(page, { headers });
  } catch {
    return Response.json({ error: { code: "index_unavailable" } }, { status: 503, headers });
  }
}
