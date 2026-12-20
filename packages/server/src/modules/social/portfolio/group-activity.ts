import { createHash } from "node:crypto";
import { z } from "zod";
import { SOCIAL_GROUP_ACTIVITY_BODY_BYTES, SOCIAL_GROUP_ACTIVITY_PATH } from "@blast/core/modules/backend-api/private/social-home-contracts.ts";
import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  GROUP_ACTIVITY_PAGE, GROUP_ACTIVITY_SPAN, groupActivityGapSchema, groupActivityRequestSchema, groupActivitySchema,
  type GroupActivity, type GroupActivityRequest, type GroupEvent,
} from "@blast/core/modules/social/contracts/group-activity.ts";
import { socialCoinTypeSchema } from "@blast/core/modules/social/contracts/primitives.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { createReadCache, SHARED_READ_TTL_MS } from "../read-cache.ts";
import { readSocialJsonWithSchema, type SocialRouteKit } from "../route-kit/route.ts";
import { socialParameter } from "../route-kit/validation.ts";
import { GROUP_COVERAGE, GROUP_PAGE } from "./group-activity-sql.ts";

type High = {
  market: string | null; presale: string | null; presale_id: string | null;
  first: string | null; receipts: string | null; deployment_fingerprint: string; chain_id: string;
};
type Row = { key: string | null; checkpoint: string; tx_slot: string; action: string; event: GroupEvent | null };
type Gaps = GroupActivity["gaps"];
const decimal = z.string().regex(/^(0|[1-9][0-9]{0,18})$/);
const pageSchema = z.strictObject({
  first: decimal, through: decimal, cp: decimal, slot: decimal, key: z.string().min(1).max(256),
  gaps: z.array(groupActivityGapSchema).max(8),
});
type Page = z.infer<typeof pageSchema>;

function invalid(): never {
  throw new SocialRouteError("invalid_parameter", { extra: { parameter: "before" } });
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

// Cursors mark a position. Revalidate visibility, coverage,
// deployment and bounds on every request. Never serialize the wallet set.
function encode(scope: string, page: Page): string {
  const token = Buffer.from(JSON.stringify(page)).toString("base64url");
  return `${hash(scope + token)}.${token}`;
}

function decode(scope: string, raw: string): Page {
  const [stamp, token, ...extra] = raw.split(".");
  if (!token || extra.length || hash(scope + token) !== stamp) invalid();
  try {
    const page = pageSchema.parse(JSON.parse(Buffer.from(token, "base64url").toString("utf8")));
    if (BigInt(page.cp) < BigInt(page.first) || BigInt(page.cp) > BigInt(page.through) || BigInt(page.slot) > 4294967295n) invalid();
    return page;
  } catch {
    invalid();
  }
}

function minimum(a: bigint, b: bigint) { return a < b ? a : b; }

async function readCoverage(db: ReadableDatabase, coin: string) {
  const { rows: coverage } = await db.read<High>(GROUP_COVERAGE, [coin]);
  const high = coverage[0];
  if (!high) throw new SocialRouteError("not_found");
  if (coverage.length !== 1 || !high.market || !high.chain_id || !high.deployment_fingerprint || (high.presale_id && !high.presale)) {
    throw new SocialRouteError("service_unavailable");
  }
  return { ...high, market: high.market };
}

function activityPage(
  rows: readonly Row[], base: Pick<GroupActivity, "coin_type" | "after_checkpoint" | "map_checkpoint">,
  scope: string, first: bigint, through: bigint, reasons: Gaps,
): GroupActivity {
  const visible = rows.slice(0, GROUP_ACTIVITY_PAGE);
  if (visible.some((row) => row.action === "unknown") && !reasons.includes("unclassified_movements")) reasons.push("unclassified_movements");
  const last = visible.at(-1);
  const next = last?.key && rows.length > GROUP_ACTIVITY_PAGE ? encode(scope, {
    first: String(first), through: String(through), gaps: reasons, cp: last.checkpoint, slot: last.tx_slot, key: last.key,
  }) : null;

  return groupActivitySchema.parse({
    ...base, first_checkpoint: String(first), through_checkpoint: String(through), status: "covered", gaps: reasons,
    events: visible.flatMap((row) => row.event ? [row.event] : []), next,
  });
}

async function read(db: ReadableDatabase, coin: string, input: GroupActivityRequest, requestKey: string): Promise<GroupActivity> {
  const { after_checkpoint, map_checkpoint, wallets, before } = input;
  const base = { coin_type: coin, after_checkpoint, map_checkpoint };
  const unavailable = (gap: Gaps[number]): GroupActivity => ({
    ...base, first_checkpoint: null, through_checkpoint: null, status: "unavailable", gaps: [gap], events: [], next: null,
  });
  const high = await readCoverage(db, coin);
  if (!high.first || !high.receipts) return unavailable("receipt_coverage_missing");

  const scope = JSON.stringify([requestKey, high.chain_id, high.deployment_fingerprint, high.presale_id]);
  const page = before ? decode(scope, before) : null;
  const after = BigInt(after_checkpoint);
  const map = BigInt(map_checkpoint);
  const receipts = BigInt(high.receipts);
  const market = BigInt(high.market);
  const presale = high.presale ? BigInt(high.presale) : map;
  const current = [receipts, market, presale].reduce(minimum, map);
  const gaps: Gaps = [];
  if (receipts < map) gaps.push("receipts_lag");
  if (market < map) gaps.push("market_lag");
  if (presale < map) gaps.push("presale_lag");
  if (current <= after) return {
    ...base, first_checkpoint: high.first, through_checkpoint: String(current), status: "behind", gaps, events: [], next: null,
  };

  let first = after + 1n;
  if (first < BigInt(high.first)) {
    gaps.push("early_history");
    first = BigInt(high.first);
  }
  if (first > current) return unavailable("early_history");
  const limit = first + BigInt(GROUP_ACTIVITY_SPAN) - 1n;
  if (limit < current) gaps.push("window_limit");
  const through = page ? BigInt(page.through) : minimum(current, limit);
  if (page && (page.first !== String(first) || through > minimum(current, limit))) invalid();

  const { rows } = await db.read<Row>(GROUP_PAGE, [
    coin, wallets, String(first), String(through), page?.cp ?? String(first), page?.slot ?? "0", page?.key ?? "",
    GROUP_ACTIVITY_PAGE + 1, high.chain_id, high.deployment_fingerprint, high.presale_id,
  ]);
  if (!rows.length) return unavailable("checkpoint_history_missing");
  return activityPage(rows, base, scope, first, through, page?.gaps ?? gaps);
}

export function createGroupActivityRoute(kit: SocialRouteKit, chain: () => ReadableDatabase) {
  const cache = createReadCache<GroupActivity>(SHARED_READ_TTL_MS, 128);
  return kit.route(
    { name: "POST /api/social/coins/{coin}/group-activity", auth: "none", bucket: "social_read_portfolio" },
    async (ctx) => {
      if (!ctx.trading) throw new SocialRouteError("not_found");
      const url = new URL(ctx.request.url);
      if (url.search) throw new SocialRouteError("invalid_request");
      const coin = socialParameter(socialCoinTypeSchema, routeParams(SOCIAL_GROUP_ACTIVITY_PATH, url.pathname)?.coin, "coin");
      const body = await readSocialJsonWithSchema(ctx.request, groupActivityRequestSchema, SOCIAL_GROUP_ACTIVITY_BODY_BYTES);
      const input = { ...body, wallets: [...body.wallets].sort() };
      const key = hash(JSON.stringify([coin, input.wallets, input.after_checkpoint, input.map_checkpoint]));
      return ctx.json(await cache.read(key + ":" + (input.before ?? ""), () => read(chain(), coin, input, key)));
    },
  );
}
