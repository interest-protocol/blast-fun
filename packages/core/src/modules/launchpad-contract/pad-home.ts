import { z } from "zod";

import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { PAD_LIST_PLACE, padCoinsPath } from "./pads.ts";

/**
 * `GET /api/launchpad/market/pads/home`: the iPhone app's first screen in one answer. It has the first page of every
 * list of every launchpad's coins, or of one launchpad with `?pad=`, and each coin once. A server keeps it ready, so
 * nobody waits for the lists to be read. The next pages come from `/pads/coins` with the list's own `query`.
 */
export const PAD_HOME_PATH = "/api/launchpad/market/pads/home";
export const PAD_HOME_PADS = ["blast", "suipump", "popular", "perpsplexity"] as const;
export type PadHomePad = (typeof PAD_HOME_PADS)[number];
/** One answer: every launchpad together, or one of them. */
export type PadHomeScope = PadHomePad | "all";
export const PAD_HOME_SCOPES: readonly PadHomeScope[] = ["all", ...PAD_HOME_PADS];

/** What each list asks `/pads/coins` for. */
export const PAD_HOME_LISTS = {
  /** The most dollars traded in 24 hours. */
  trending: { sort: "volume" },
  new: { sort: "new" },
  /** The closest to graduating. */
  bonding: { status: "bonding", sort: "graduation" },
  /** The newest graduates. */
  graduated: { status: "graduated", sort: "new" },
} as const;
export type PadHomeList = keyof typeof PAD_HOME_LISTS;
export const PAD_HOME_LIST_NAMES = Object.keys(PAD_HOME_LISTS) as readonly PadHomeList[];

export const PAD_HOME_ROWS = 20;
/** How often the app reads it again. */
export const PAD_HOME_READ_MS = 5_000;
/** A list that couldn't be read anew stays this long, and says when it was read. */
export const PAD_HOME_LIST_MOST_MS = 10 * 60_000;

export function padHomeQuery(scope: PadHomeScope, name: PadHomeList): ReadonlyMap<string, string> {
  return new Map(Object.entries({ ...(scope === "all" ? {} : { pad: scope }), ...PAD_HOME_LISTS[name], limit: String(PAD_HOME_ROWS), line: "1" }));
}
export const padHomeListPath = (scope: PadHomeScope, name: PadHomeList) => padCoinsPath(padHomeQuery(scope, name));

const ms = z.number().int().nonnegative();
const checkpoint = z.number().int().nonnegative();
const price = z.string().max(120).regex(/^(?:0|[1-9]\d*)(?:\.\d+)?$/);
/** The coin is blast-infra's own (docs/api.md, "Every launchpad's coins"), and goes to the app whole. */
const coin = z.looseObject({
  launch_id: z.string().regex(SUI_OBJECT_ID_PATTERN), pad: z.string(), status: z.string(),
  /** The day's prices, shortened to six digits. */
  price_usd_line: z.array(price.nullable()).max(100).optional(),
});
export type PadHomeCoin = Readonly<z.infer<typeof coin>>;

/** What a list's page has of its own. */
const progress = {
  /** How far the other launchpads' coins are read. */
  pads_checkpoint: checkpoint.nullable(), pads_timestamp_ms: ms.nullable(),
  /** How far Blast's own are. */
  provenance: z.looseObject({ checkpoint: checkpoint.nullable(), timestamp_ms: ms.nullable() }),
};
export const padHomePageSchema = z.object({
  coins: z.array(coin).max(PAD_HOME_ROWS),
  next_offset: z.number().int().positive().max(999_999).nullable(),
  /** Where the next page goes on in a list that has one, better than its offset. */
  next_cursor: z.string().regex(PAD_LIST_PLACE).nullish(),
  ...progress,
});
export type PadHomePage = Readonly<z.infer<typeof padHomePageSchema>>;

const list = z.object({
  /** When our server read it. */
  read_ms: ms,
  /** In the list's order. Each names one of `coins`. */
  launch_ids: z.array(z.string()).max(PAD_HOME_ROWS),
  /** The `/pads/coins` query of the next page, without its first `?`. Null on the last page. */
  next: z.string().nullable(),
  ...progress,
});
export const padHomeSchema = z.object({
  pad: z.enum(PAD_HOME_PADS).nullable(),
  /** Null when a list was never read, or not for ten minutes. */
  lists: z.object({ trending: list.nullable(), new: list.nullable(), bonding: list.nullable(), graduated: list.nullable() }),
  coins: z.array(coin),
  next_read_ms: z.number().int().positive(),
});
export type PadHome = Readonly<z.infer<typeof padHomeSchema>>;
