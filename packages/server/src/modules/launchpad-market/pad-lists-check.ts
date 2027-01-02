import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { PadCard, SavedPadCoins, SavedPads, SavedPadsReader } from "@blast/core/modules/launchpad-contract/pad-cards.ts";
import { PAD_HOME_LIST_NAMES, PAD_HOME_SCOPES, padHomeQuery } from "@blast/core/modules/launchpad-contract/pad-home.ts";
import { PAD_LIST_PLACE, padCoinsPath } from "@blast/core/modules/launchpad-contract/pads.ts";

import { createPadLists, padListQuery, type PadListQuery } from "./pad-lists.ts";

/**
 * Compares the lists made from saved coins with the ones that blast-infra reads today. Nothing starts it yet.
 *
 * The two are never read at the same moment, and something always trades. So the saved coins are read before and after
 * today's answer. What is the same both times was the same in between, and has to be in the answer: each figure by
 * itself, and the order of the coins whose place didn't change. Everything else is `moving`. What a trade moves can
 * also come back to where it was, so those figures of a coin that traded say nothing.
 */

const progress = z.object({ checkpoint: z.number().int().nullable(), timestamp_ms: z.number().int().nullable() });
const answerSchema = z.object({
  coins: z.array(z.looseObject({
    launch_id: z.string(), pad: z.string(), launched_ms: z.number().int(),
    quote: z.looseObject({ coin_type: z.string(), usd_price: z.string().nullable() }),
    special: z.unknown(),
  })).max(100),
  next_offset: z.number().int().nullable(),
  next_cursor: z.string().regex(PAD_LIST_PLACE).nullish(),
  pads_checkpoint: z.number().int().nullable(), pads_timestamp_ms: z.number().int().nullable(),
  provenance: progress,
});
type Answer = Readonly<z.infer<typeof answerSchema>>;

/** `at`: a figure's name, `place` for another coin there, `unknown` for a coin that the saved list doesn't have, or `next` for how the list goes on. */
export type PadListDifference = Readonly<{ launch_id: string | null; at: string; today: unknown; saved: unknown }>;
export type PadListCheck = Readonly<{
  /** `missed`: the answer says nothing, because the saved coins weren't read to its checkpoint or every one of its coins moved. */
  outcome: "same" | "different" | "missed";
  /** The coins whose place was compared, the ones that moved meanwhile, and Blast's curves, which aren't saved yet. */
  compared: number; moving: number; curves: number;
  differences: readonly PadListDifference[];
}>;

/** A presale's coin says which presale launched it. Blast's other coins are launched on its curve. */
const onBlastCurve = ({ pad, special }: Answer["coins"][number]) => pad === "blast" && !z.looseObject({ presale_id: z.string() }).safeParse(special).success;

const within = (before: number | null, at: number | null, after: number | null) => before !== null && at !== null && after !== null && before <= at && at <= after;

/** Both looks at the saved coins as of the answer's time. A quote whose dollars moved in between has the answer's. */
function asOf([before, after]: readonly [SavedPads, SavedPads], answer: Answer, coins: Answer["coins"]): readonly [SavedPads, SavedPads] {
  const usdOf = (rows: Answer["coins"]) => new Map(rows.map(({ quote }) => [quote.coin_type, quote.usd_price]));
  const answered = { pads: usdOf(coins.filter(({ pad }) => pad !== "blast")), blast: usdOf(coins.filter(({ pad }) => pad === "blast")) };
  const priced = (saved: SavedPads, group: "pads" | "blast"): SavedPadCoins => ({
    cards: saved[group].cards,
    rates: new Map([...saved[group].rates].map(([type, rate]) => {
      const moved = before[group].rates.get(type)?.usd !== after[group].rates.get(type)?.usd;
      return [type, moved && answered[group].has(type) ? { ...rate, usd: answered[group].get(type)! } : rate];
    })),
  });
  const at = (saved: SavedPads): SavedPads => ({ ...saved, pads: priced(saved, "pads"), blast: priced(saved, "blast"), pads_timestamp_ms: answer.pads_timestamp_ms, provenance: answer.provenance });
  return [at(before), at(after)];
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null;
/** What a trade can change and a later one change back. */
const TRADED: ReadonlySet<string> = new Set([
  "raised", "progress_bps", "supply", "price", "price_usd", "market_cap_usd", "windows", "liquidity", "holders", "top10_bps", "dev", "price_usd_line", "past_line",
]);

/** The figures that both looks agree on and the answer doesn't. */
function* unlike(today: unknown, before: unknown, after: unknown, at = ""): Generator<Omit<PadListDifference, "launch_id">> {
  if (isObject(today) && isObject(before) && isObject(after) && Array.isArray(today) === Array.isArray(after)) {
    for (const name of new Set([today, before, after].flatMap((value) => Object.keys(value)))) yield* unlike(today[name], before[name], after[name], at ? `${at}.${name}` : name);
  } else if (isDeepStrictEqual(before, after) && !isDeepStrictEqual(today, after)) yield { at, today, saved: after };
}

type Listed = ReturnType<ReturnType<typeof createPadLists>["whole"]>[number];
type Page = Readonly<{
  query: PadListQuery; answer: Answer;
  /** The answer's coins whose place didn't change, and the whole list of such coins. */
  rows: readonly string[]; still: readonly Listed[];
  /** How many coins the list has at least and at most: some came or went meanwhile, and Blast's curves aren't known. */
  least: number; most: number;
}>;
const goesOn = ({ next_offset: offset, next_cursor: cursor }: Answer) => offset !== null || Boolean(cursor);

/** Where in `still` the page starts. Coins that moved can be before it, so a later page can start that much sooner. */
function startOf({ query, rows, still, most }: Page): number {
  const found = still.findIndex(({ launch_id: id }) => id === rows[0]);
  return found === -1 || found > query.offset ? query.offset : Math.max(found, query.offset - (most - still.length));
}

/** The first place where a page has another coin than `still` has there. */
function misplaced(page: Page): PadListDifference | null {
  const { answer, rows, still } = page;
  const start = startOf(page);
  // A page is an unbroken part of the list, and after the last one comes nothing.
  const expected = still.slice(start, goesOn(answer) ? start + rows.length : undefined);
  for (let place = 0; place < Math.max(rows.length, expected.length); place += 1) {
    const [today, saved] = [rows[place] ?? null, expected[place]?.launch_id ?? null];
    if (today !== saved) return { launch_id: today ?? saved, at: "place", today, saved };
  }
  return null;
}

/** What is wrong with how a list goes on. */
function wrongNext(page: Page): PadListDifference | null {
  const { query, answer, still, least, most } = page;
  const more = goesOn(answer);
  const wrong = (today: unknown, saved: unknown): PadListDifference => ({ launch_id: null, at: "next", today, saved });
  const size = answer.coins.length;
  if (more ? size !== query.limit : size > query.limit) return wrong(`${size} coins`, `${query.limit} coins`);
  const end = query.offset + size;
  if (more ? end >= most : end < least) return wrong(more ? "more" : "the end", more ? "the end" : "more");
  const offset = more && !query.after ? query.offset + query.limit : null;
  if (answer.next_offset !== offset) return wrong(answer.next_offset, offset);
  if (Boolean(answer.next_cursor) !== (more && query.sort === "graduation")) return wrong(answer.next_cursor ?? null, "a cursor only for graduation");
  const last = answer.coins.at(-1);
  if (!answer.next_cursor || !last) return null;
  const place = still.find(({ launch_id: id }) => id === last.launch_id)?.place;
  const ending = `-${last.launched_ms}-${last.launch_id}`;
  return answer.next_cursor.endsWith(place ?? ending) ? null : wrong(answer.next_cursor, place ?? ending);
}

/** One look at the saved coins: every card, and the whole list in order, by launch. */
type Look = Readonly<{ cards: ReadonlyMap<string, PadCard>; list: ReadonlyMap<string, Listed> }>;
const lookAt = (saved: SavedPads, query: PadListQuery): Look => ({
  cards: new Map([...saved.pads.cards, ...saved.blast.cards].map((card) => [card.launch_id, card])),
  list: new Map(createPadLists(saved).whole(query).map((coin) => [coin.launch_id, coin])),
});
type Looks = Readonly<{ before: Look; after: Look }>;
const tradedIn = ({ before, after }: Looks, id: string) => before.cards.get(id)?.last_trade_ms !== after.cards.get(id)?.last_trade_ms;

/** What is wrong with a coin by itself. */
function wrongCoin(today: Answer["coins"][number], looks: Looks): PadListDifference[] {
  const { launch_id: id, pad } = today;
  const { before, after } = looks;
  const [was, is] = [before.list.get(id), after.list.get(id)];
  if (was && is) {
    const traded = tradedIn(looks, id);
    return [...unlike(today, was.row(), is.row())].filter(({ at }) => !traded || !TRADED.has(at.split(".")[0]!)).map((unequal) => ({ launch_id: id, ...unequal }));
  }
  // It came or went in between, unless nothing happened to it.
  return !was && !is && isDeepStrictEqual(before.cards.get(id), after.cards.get(id)) ? [{ launch_id: id, at: "unknown", today: pad, saved: null }] : [];
}

export function comparePadList(query: PadListQuery, answer: Answer, savedBefore: SavedPads, savedAfter: SavedPads): PadListCheck {
  const coins = answer.coins.filter((coin) => !onBlastCurve(coin));
  const curves = answer.coins.length - coins.length;
  if (!within(savedBefore.pads_checkpoint, answer.pads_checkpoint, savedAfter.pads_checkpoint)
    || !within(savedBefore.provenance.checkpoint, answer.provenance.checkpoint, savedAfter.provenance.checkpoint)) {
    return { outcome: "missed", compared: 0, moving: coins.length, curves, differences: [] };
  }
  const [savedThen, savedNow] = asOf([savedBefore, savedAfter], answer, coins);
  const looks: Looks = { before: lookAt(savedThen, query), after: lookAt(savedNow, query) };
  const [before, after] = [looks.before.list, looks.after.list];
  // blast-infra ranks a presale's volume by the other launchpads' day, and a saved coin only knows its own.
  const sales = new Set(query.sort === "volume" && answer.pads_timestamp_ms !== answer.provenance.timestamp_ms ? savedAfter.blast.cards.map((card) => card.launch_id) : []);
  const still = [...after.values()].filter(({ launch_id: id, place }) => before.get(id)?.place === place && !sales.has(id) && (query.sort === "new" || !tradedIn(looks, id)));
  const stillIds = new Set(still.map((coin) => coin.launch_id));
  const rows = coins.map((coin) => coin.launch_id).filter((id) => stillIds.has(id));
  const either = new Set([...before.keys(), ...after.keys()]).size;
  const page: Page = {
    query, answer, rows, still,
    least: before.size + after.size - either, most: query.pad === null || query.pad === "blast" ? Infinity : either,
  };

  const differences: PadListDifference[] = [misplaced(page), wrongNext(page)].filter((difference) => difference !== null);
  differences.push(...coins.flatMap((coin) => wrongCoin(coin, looks)));
  const missed = coins.length > 0 && rows.length === 0;
  return { outcome: differences.length > 0 ? "different" : missed ? "missed" : "same", compared: rows.length, moving: coins.length - rows.length, curves, differences };
}

export type PadListsCheckSources = Readonly<{ saved: SavedPadsReader; /** The text of blast-infra's answer, as `createPadHome` reads it. */ today: (path: string) => Promise<string> }>;
type Values = ReadonlyMap<string, string>;

/** One page of today's, and what the next one is asked for. */
export async function checkPadListPage({ saved, today }: PadListsCheckSources, values: Values): Promise<Readonly<{ check: PadListCheck; next: Values | null }>> {
  const query = padListQuery(values);
  const before = await saved();
  const answer = answerSchema.parse(JSON.parse(await today(padCoinsPath(values))));
  const check = comparePadList(query, answer, before, await saved());
  const more = new Map(values);
  more.delete("offset");
  if (answer.next_cursor) more.set("cursor", answer.next_cursor);
  else if (answer.next_offset !== null) more.set("offset", String(answer.next_offset));
  // A list that goes on wrongly isn't followed.
  return { check, next: goesOn(answer) && !check.differences.some(({ at }) => at === "next") ? more : null };
}

/** Home's lists of each launchpad and of all together, and the iPhone app's Trending and its filters. */
export const PAD_LISTS_TO_CHECK: readonly Values[] = [
  ...PAD_HOME_SCOPES.flatMap((scope) => PAD_HOME_LIST_NAMES.map((name) => padHomeQuery(scope, name))),
  ...[
    { sort: "volume" }, { sort: "volume", ungraduated: "blast" }, { sort: "new", ungraduated: "blast,suipump" },
    { sort: "volume", status: "bonding" }, { sort: "volume", status: "graduated" }, { sort: "active" },
  ].map((list) => new Map(Object.entries({ ...list, limit: "100" }))),
];

/** Checks every page of each list, one after another, until `signal` ends it. Every answer is one read of blast-infra. */
export async function checkPadLists(sources: PadListsCheckSources, signal: AbortSignal, lists = PAD_LISTS_TO_CHECK): Promise<void> {
  for (const list of lists) {
    const seen = new Set<string>();
    for (let values: Values | null = list; values && !signal.aborted;) {
      const path = `${new URLSearchParams([...values])}`;
      // A cursor can lead back to a page that was read.
      if (seen.has(path)) break;
      seen.add(path);
      try {
        const { check: { differences, ...check }, next } = await checkPadListPage(sources, values);
        observeMetric("launchpad.pad_lists_check", { path, ...check, differences: differences.length, first: differences[0] ? JSON.stringify(differences[0]).slice(0, 500) : null });
        values = next;
      } catch (error) {
        observeMetric("launchpad.pad_lists_check", { path, outcome: "failed", cause: errorLabel(error) });
        values = null;
      }
    }
  }
}
