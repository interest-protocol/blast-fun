import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { SavedPadCoins, SavedPads, SavedPadsReader } from "@blast/core/modules/launchpad-contract/pad-cards.ts";
import { PAD_HOME_LIST_NAMES, PAD_HOME_SCOPES, padHomeQuery } from "@blast/core/modules/launchpad-contract/pad-home.ts";
import { padCoinsPath } from "@blast/core/modules/launchpad-contract/pads.ts";

import { createPadLists, padListQuery, type PadListQuery } from "./pad-lists.ts";

/**
 * Compares the lists made from saved coins with the ones that blast-infra reads today. Nothing starts it yet.
 *
 * The two are never read at the same moment, and something always trades. So the saved coins are read before and after
 * today's answer. A coin that is the same both times was the same in between, and has to have the same place among its
 * like and the same figures. One that changed is `moving`, and only has to be known. The answer says what a quote was
 * worth when it was made, so a price that moves doesn't matter.
 */

const progress = z.object({ checkpoint: z.number().int().nullable(), timestamp_ms: z.number().int().nullable() });
const answerSchema = z.object({
  coins: z.array(z.looseObject({
    launch_id: z.string(), pad: z.string(),
    quote: z.looseObject({ coin_type: z.string(), usd_price: z.string().nullable() }),
    special: z.unknown(),
  })).max(100),
  next_offset: z.number().int().nullable(),
  next_cursor: z.string().nullish(),
  pads_checkpoint: z.number().int().nullable(), pads_timestamp_ms: z.number().int().nullable(),
  provenance: progress,
});
type Answer = Readonly<z.infer<typeof answerSchema>>;

/** `at`: a figure's name, `place` for another coin there, `unknown` for a coin that isn't saved, or `next`. */
export type PadListDifference = Readonly<{ launch_id: string | null; at: string; today: unknown; saved: unknown }>;
export type PadListCheck = Readonly<{
  /** `missed`: the saved coins weren't read to the answer's checkpoint, so it says nothing. */
  outcome: "same" | "different" | "missed";
  /** The coins whose place and figures were compared, the ones that changed meanwhile, and Blast's curves, which aren't saved yet. */
  compared: number; moving: number; curves: number;
  differences: readonly PadListDifference[];
}>;

/** A presale's coin says which presale launched it. Blast's other coins are launched on its curve. */
const onBlastCurve = ({ pad, special }: Answer["coins"][number]) => pad === "blast" && !z.looseObject({ presale_id: z.string() }).safeParse(special).success;

const within = (before: number | null, at: number | null, after: number | null) => before !== null && at !== null && after !== null && before <= at && at <= after;

/** The saved coins as they are at the answer's time and with the answer's dollars. */
function asOf(saved: SavedPads, answer: Answer): SavedPads {
  const usd = new Map(answer.coins.map(({ quote }) => [quote.coin_type, quote.usd_price]));
  const priced = ({ cards, rates }: SavedPadCoins): SavedPadCoins => ({
    cards, rates: new Map([...rates].map(([type, rate]) => [type, { ...rate, usd: usd.has(type) ? usd.get(type)! : rate.usd }])),
  });
  return { ...saved, pads: priced(saved.pads), blast: priced(saved.blast), pads_timestamp_ms: answer.pads_timestamp_ms, provenance: answer.provenance };
}

/** The launches whose card and quote are the same in both. */
function settled(before: SavedPads, after: SavedPads): ReadonlySet<string> {
  const same = (was: SavedPadCoins, is: SavedPadCoins) => {
    const cards = new Map(was.cards.map((card) => [card.launch_id, card]));
    const rates = new Set([...is.rates].filter(([type, rate]) => isDeepStrictEqual(rate, was.rates.get(type))).map(([type]) => type));
    return is.cards.filter((card) => (rates.has(card.quote.coin_type) || !was.rates.has(card.quote.coin_type) && !is.rates.has(card.quote.coin_type))
      && isDeepStrictEqual(card, cards.get(card.launch_id))).map((card) => card.launch_id);
  };
  return new Set([...same(before.pads, after.pads), ...same(before.blast, after.blast)]);
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
function* unlike(today: unknown, saved: unknown, at = ""): Generator<Omit<PadListDifference, "launch_id">> {
  if (isRecord(today) && isRecord(saved)) {
    for (const name of new Set([...Object.keys(today), ...Object.keys(saved)])) yield* unlike(today[name], saved[name], at ? `${at}.${name}` : name);
  } else if (!isDeepStrictEqual(today, saved)) yield { at, today, saved };
}

type Whole = ReturnType<ReturnType<typeof createPadLists>["whole"]>;
/** The first place where a page has another coin than `whole` has there, both without the coins that moved. */
function misplaced(query: PadListQuery, answer: Answer, rows: Answer["coins"], whole: Whole): PadListDifference | null {
  // A page is an unbroken part of the list. Coins that moved and Blast's curves can come before it, so a later page can start sooner.
  const found = whole.findIndex(({ launch_id: id }) => id === rows[0]?.launch_id);
  const first = found === -1 || found > query.offset ? query.offset : found;
  const start = query.offset === 0 ? 0 : first;
  // After the last page comes nothing.
  const expected = whole.slice(start, answer.next_offset === null && !answer.next_cursor ? undefined : start + rows.length);
  for (let place = 0; place < Math.max(rows.length, expected.length); place += 1) {
    const [today, saved] = [rows[place]?.launch_id ?? null, expected[place]?.launch_id ?? null];
    if (today !== saved) return { launch_id: today ?? saved, at: "place", today, saved };
  }
  return null;
}

/** `cursor`: what comes after the page's last coin, undefined when that coin moved. */
function wrongNext(query: PadListQuery, { next_cursor: today, next_offset: offset }: Answer, cursor: string | null | undefined): PadListDifference | null {
  if (today && cursor !== undefined && cursor !== today) return { launch_id: null, at: "next", today, saved: cursor };
  const saved = query.offset + query.limit;
  return offset === null || offset === saved ? null : { launch_id: null, at: "next", today: offset, saved };
}

export function comparePadList(query: PadListQuery, answer: Answer, savedBefore: SavedPads, savedAfter: SavedPads): PadListCheck {
  const curves = answer.coins.filter(onBlastCurve).length;
  if (!within(savedBefore.pads_checkpoint, answer.pads_checkpoint, savedAfter.pads_checkpoint)
    || !within(savedBefore.provenance.checkpoint, answer.provenance.checkpoint, savedAfter.provenance.checkpoint)) {
    return { outcome: "missed", compared: 0, moving: 0, curves, differences: [] };
  }
  const [before, after] = [asOf(savedBefore, answer), asOf(savedAfter, answer)];
  const still = settled(before, after);
  const known = new Set([before, after].flatMap(({ pads, blast }) => [...pads.cards, ...blast.cards]).map((card) => card.launch_id));
  const whole = createPadLists(after).whole(query).filter(({ launch_id: id }) => still.has(id));
  const coins = answer.coins.filter((coin) => !onBlastCurve(coin));
  const rows = coins.filter(({ launch_id: id }) => still.has(id));
  const differences: PadListDifference[] = coins.filter(({ launch_id: id }) => !known.has(id)).map(({ launch_id: id, symbol }) => ({ launch_id: id, at: "unknown", today: symbol, saved: null }));

  const place = misplaced(query, answer, rows, whole);
  if (place) differences.push(place);
  const byId = new Map(whole.map((coin) => [coin.launch_id, coin]));
  for (const row of rows) for (const unequal of unlike(row, byId.get(row.launch_id)?.row() ?? null)) differences.push({ launch_id: row.launch_id, ...unequal });
  const next = wrongNext(query, answer, byId.get(answer.coins.at(-1)?.launch_id ?? "")?.cursor);
  if (next) differences.push(next);
  return { outcome: differences.length > 0 ? "different" : "same", compared: rows.length, moving: coins.length - rows.length, curves, differences };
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
  return { check, next: answer.next_cursor || answer.next_offset !== null ? more : null };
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
    for (let values: Values | null = list; values && !signal.aborted;) {
      const path = padCoinsPath(values);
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
