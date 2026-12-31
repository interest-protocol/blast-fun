import { TransactionError } from "@mysten/sui/client";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { browserLists } from "#web/lib/browser-storage.ts";
import { ANSWER_MS, followTrade, lastMayLand, LOST_ANSWER_MS, type TradeWord } from "#web/components/social/trade/trade-settlement.ts";
import type { TradeLook, TradeSettlement } from "#web/components/social/trade/trade-kit.ts";
import { inTime, NotSent } from "#web/components/social/trade/trade-turns.ts";

import type { TradeDirection } from "./curve-adapter";
import type { LastTrade } from "./use-open-trade";

/** What says that signed bytes can never run any more. */
export type Bounds = Readonly<{
  /** The last epoch they can run in; null when they have none. */
  lastEpoch: string | null;
  /** The objects only they may use at this version: the wallet's coins, and the coins that pay the gas. */
  objects: readonly Readonly<{ id: string; version: string }>[];
}>;

/** A trade that was signed and that nobody has said the end of yet. */
export type OpenTrade = Readonly<{
  digest: string;
  side: TradeDirection;
  atMs: number;
  /** Until then no node's word ends it. It also says who pays the gas of a trade without `Bounds` (`BLAST_PAID_MS`). */
  untilMs: number;
  /** The site says its end, also after a reload (`sent-trades.ts`), so a form stays quiet. */
  tapped?: boolean;
}> & Partial<Bounds>;

/**
 * Where a trade is looked for: a wallet, and the launch while the coin is on its curve, or the coin type on a pool. A
 * curve trade is kept under both, because the coin can leave its curve before the trade's end is known.
 */
export type Place = Readonly<{ coin: string; address: string }>;

const SPONSORED_MS = 15 * 60_000;
const OWN_GAS_MS = 48 * 60 * 60_000;
export const lastMoment = (sentMs: number, sponsored: boolean): number => sentMs + (sponsored ? SPONSORED_MS : OWN_GAS_MS);

export type TradeEnd = Exclude<TradeLook, "pending">;

/** How long the form that sent it has to say the end itself. */
const OWN_FORM_MS = 4_000;

const walletKey = (address: string) => `blast:open-trade:v1:${normalizeSuiAddress(address)}:`;
const keyOf = ({ coin, address }: Place) => `${walletKey(address)}${coin.includes("::") ? normalizeStructTag(coin) : coin}`;
/** A full storage keeps that a trade is open rather than what could end it sooner. */
const kept = browserLists(isOpenTrade, (trade) => ({ ...trade, objects: undefined, lastEpoch: undefined }));
/**
 * Each trade has a record of its own, a list of one: tabs that write in the same moment never take away each other's
 * trades. A page opened before that kept a place's trades in one list, under the key alone.
 */
const recordOf = (place: Place, digest: string) => `${keyOf(place)}#${digest}`;
const openTrades = (place: Place): readonly OpenTrade[] => {
  const key = keyOf(place);
  const trades = [key, ...kept.keys(`${key}#`)].flatMap((each) => kept.read(each));
  // The records come last, so theirs is the word that counts.
  return [...new Map(trades.map((trade) => [trade.digest, trade])).values()].sort((a, b) => a.atMs - b.atMs);
};
/** The trades nobody has to look for in this tab: their own form is still on them, or their end is known. */
const attended = new Set<string>();
/** Of those, the ones that are not late: only their own form shows them. */
const onTime = new Set<string>();
/** How each trade ended that this tab saw end. */
const ends = new Map<string, TradeEnd>();
const listeners = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };

function isOpenTrade(value: unknown): value is OpenTrade {
  const { digest, side, atMs, untilMs } = (value ?? {}) as Partial<OpenTrade>;
  return typeof digest === "string" && (side === "buy" || side === "sell") && typeof atMs === "number" && typeof untilMs === "number";
}

type NewOpenTrade = Omit<OpenTrade, "atMs" | "untilMs"> & Readonly<{ sponsored: boolean }>;
const openTradeOf = ({ sponsored, ...sent }: NewOpenTrade, atMs: number): OpenTrade => ({ ...sent, objects: sent.objects?.slice(-1), atMs, untilMs: lastMoment(atMs, sponsored) });

/**
 * Written before the trade is sent, so a reload or another tab knows of it. Kept small, because every open trade shares
 * one storage with older tabs: of `objects` only the last, the coin that pays the gas. The wallet's next transaction uses
 * that one up, and one is proof enough. False when the browser did not take it, so only this page knows of it.
 */
export function keepOpenTrade(place: Place, sent: NewOpenTrade, atMs = Date.now()): boolean {
  attended.add(sent.digest);
  onTime.add(sent.digest);
  const written = kept.write(recordOf(place, sent.digest), [openTradeOf(sent, atMs)]);
  changed();
  return written;
}
/** How many more characters the browser holds after `keepOpenTrade`, at most. */
export const openTradeGrowth = (place: Place, sent: NewOpenTrade, atMs: number): number => kept.growth(recordOf(place, sent.digest), [openTradeOf(sent, atMs)]);

/** Its form still waits, and longer than a trade takes: the coin's other forms hear of it. */
export function lateOpenTrade(digest: string): void {
  if (onTime.delete(digest)) changed();
}

/** Its form has gone, or no longer waits for it. */
export function leaveOpenTrade(digest: string): void {
  onTime.delete(digest);
  if (attended.delete(digest)) changed();
}

/** Its end is known, for every form of the wallet. Whether it was still open in this place: whoever closes it says how it ended. */
export function dropOpenTrade(place: Place, digest: string, end?: TradeEnd): boolean {
  if (end) ends.set(digest, end);
  attended.add(digest);
  onTime.add(digest);
  const wasOpen = openTrades(place).some((trade) => trade.digest === digest);
  // A coin's curve and its pool both know of it.
  for (const key of kept.keys(walletKey(place.address))) {
    const trades = kept.read(key);
    const others = trades.filter((trade) => trade.digest !== digest);
    if (others.length < trades.length) kept.write(key, others);
  }
  changed();
  return wasOpen;
}

/** The open trades a form of the coin tells of, the oldest first. */
export function leftOpen(place: Place): readonly OpenTrade[] {
  return openTrades(place).filter(({ digest }) => !onTime.has(digest));
}

/** Of those, the ones no form of this tab waits for. */
export const unattended = (place: Place): readonly OpenTrade[] => leftOpen(place).filter(({ digest }) => !attended.has(digest));

/** How long ago an open trade was sent. */
export const openTradeAge = (place: Place, digest: string): number => Math.max(0, Date.now() - (openTrades(place).find((trade) => trade.digest === digest)?.atMs ?? Date.now()));

/** How a trade ended, or `gone` when another tab closed it; null while it is open. */
export function endOfTrade(place: Place, digest: string): TradeEnd | null {
  return openTrades(place).some((trade) => trade.digest === digest) ? null : ends.get(digest) ?? "gone";
}

/** How often it is checked whether a trade on its way is over. */
const RECHECK_MS = 250;

/** What a node answers about a transaction it was sent. */
export type SentAnswer = Readonly<{ Transaction?: Readonly<{ digest: string }>; FailedTransaction?: Readonly<{ digest: string }> }>;

/**
 * Sends a signed transaction, and keeps it as an open trade until its answer is in: one about this very transaction, in
 * time. Any other one, or none, throws and leaves the trade open. The first of `places` says how it ended then.
 */
export async function sendOpenTrade<Answer extends SentAnswer>(places: readonly Place[], trade: Pick<OpenTrade, "digest" | "side"> & Partial<Bounds>, send: () => Promise<Answer>): Promise<Answer> {
  for (const place of places) keepOpenTrade(place, { ...trade, sponsored: false, ...(place === places[0] ? {} : { tapped: true }) });
  // The coin's other forms hear of it from now on.
  lateOpenTrade(trade.digest);
  try {
    const answer = await inTime(send, ANSWER_MS, () => new Error("no answer"));
    if ((answer.Transaction ?? answer.FailedTransaction)?.digest !== trade.digest) throw new Error("an answer about another transaction");
    for (const place of places) dropOpenTrade(place, trade.digest, answer.Transaction ? "confirmed" : "failed");
    return answer;
  } catch (error) {
    leaveOpenTrade(trade.digest);
    throw error;
  }
}

/** The open trades that a new one of this side could repeat. `beside`: those the trader knows of. */
export const couldRepeat = (place: Place, side: TradeDirection, beside: readonly string[] = []): readonly OpenTrade[] => {
  const known = new Set(beside);
  return openTrades(place).filter((trade) => trade.side === side && !known.has(trade.digest));
};

/** Why a trade is not sent. */
export const repeatRefused = (word: TradeWord): string => `Nothing was sent. ${lastMayLand(word)}`;

/**
 * The last check before a trade is signed, and once more before it is sent, in every form and tab (one tap has `repeatOf`): while another one
 * of its side may still go through, this one is not sent. One that just went out gets the time a trade takes. `beside`:
 * the open trades the trader was asked about, whose yes was for this trade alone.
 */
export async function refuseRepeat(place: Place, side: TradeDirection, beside: readonly string[] = [], word: TradeWord = side): Promise<void> {
  const from = Date.now();
  for (;;) {
    const open = couldRepeat(place, side, beside);
    if (open.length === 0) return;
    // At least one more look: another tab's news can come a moment after its turn.
    if (Date.now() > from && open.some(({ atMs }) => Date.now() - Math.min(atMs, from) > OWN_FORM_MS)) throw new NotSent(repeatRefused(word));
    await new Promise((resolve) => setTimeout(resolve, RECHECK_MS));
  }
}

/** Hears a change made here, and one made in another tab. */
export function onOpenTrade(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

type Look = { readonly wanted: () => boolean; unsure: boolean };
/** The looks of this tab, one for each trade whoever asks. A look goes on when its form closes or the trader leaves the page. */
const looks = new Map<string, Look>();

/** Whether the look for a trade has gone on for so long that a form no longer waits for it. */
export const lookIsUnsure = (digest: string): boolean => looks.get(digest)?.unsure === true;

/** Asks Sui once (`readOpenTrade`). */
type Settlement = (trade: OpenTrade) => Promise<TradeSettlement>;
type Tell = (trade: OpenTrade, end: "confirmed" | "failed") => void;

/** Looks for each open trade no form is on, while the viewer is the same, and tells its end once. */
export function lookForOpenTrades(place: Place, settlement: Settlement, sameViewer: () => boolean, tell: Tell): void {
  for (const trade of unattended(place)) {
    if (!looks.get(trade.digest)?.wanted()) void lookFor(place, trade, () => settlement(trade), sameViewer, tell);
  }
}

async function lookFor(place: Place, trade: OpenTrade, ask: () => Promise<TradeSettlement>, sameViewer: () => boolean, tell: Tell): Promise<void> {
  // Another tab, or its own form, may close it first.
  const wanted = () => sameViewer() && openTrades(place).some(({ digest }) => digest === trade.digest);
  const look: Look = { wanted, unsure: false };
  const unsure = () => { look.unsure = true; changed(); };
  looks.set(trade.digest, look);
  const end = await settleOpenTrade(ask, trade, wanted, unsure);
  // The viewer left: the trade stays open for the day they are back.
  if (end === "pending" || !wanted()) return unsure();
  looks.delete(trade.digest);
  if (dropOpenTrade(place, trade.digest, end) && end !== "gone" && !trade.tapped) tell(trade, end);
}

/** The chain Blast trades on, by its first checkpoint, as every answer of a node names it. */
const MAINNET = "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S";
/** An epoch is a day. A node that says it is a year of them past the trade says nothing. */
const MOST_EPOCHS_ON = 365n;
/** Blast's gas is good for the epoch it was given in and the next one: with a day to spare, three days. */
const BLAST_PAID_MS = 3 * 24 * 60 * 60_000;

/**
 * Whether the node that does not know a trade is past the last moment it could run in. Every answer names the node's
 * chain, its epoch and its time, the one that says it does not have a digest too. No node ends a trade before `untilMs`:
 * one that is wrong about its epoch could do so seconds after the trade was sent. A trade whose last epoch this page
 * does not know (kept by an older version, or its bytes never came) ends by the node's time. So does one the wallet pays
 * for, which may have no last epoch: nothing proves then that it never runs, but one that was written down and never sent
 * would stay open for good. The time also has to go by here, because this device's clock says when it was sent, and it may
 * be days slow. All of it by `askedMs`: an answer says how things were when it was asked for.
 */
function pastItsEnd(error: TransactionError, askedMs: number, { digest, atMs, untilMs, lastEpoch }: Ending): boolean {
  const meta = (error.cause as Readonly<{ meta?: Readonly<Record<string, unknown>> }> | undefined)?.meta ?? {};
  const count = (name: string) => typeof meta[name] === "string" && /^\d{1,20}$/.test(meta[name]) ? BigInt(meta[name]) : 0n;
  if (error.digest !== digest || meta["x-sui-chain-id"] !== MAINNET || askedMs <= untilMs) return false;
  const walletPaid = untilMs - atMs >= OWN_GAS_MS;
  if (lastEpoch === undefined || (lastEpoch === null && walletPaid)) {
    const endMs = walletPaid ? untilMs : atMs + BLAST_PAID_MS;
    return askedMs > endMs && count("x-sui-timestamp-ms") > BigInt(endMs);
  }
  if (lastEpoch === null) return false;
  const past = count("x-sui-epoch") - BigInt(lastEpoch);
  return past > 0n && past <= MOST_EPOCHS_ON;
}

type Ending = Pick<OpenTrade, "digest" | "atMs" | "untilMs" | "lastEpoch">;

/**
 * One look at a sent trade. `gone`: a node that is past the last moment the trade could run in does not know it, so it
 * never will be. Neither time that went by here nor a look without an answer proves that: the look throws, and the trade
 * stays open.
 */
export async function lookAtTrade(ask: () => Promise<TradeSettlement>, trade: Ending): Promise<TradeLook> {
  const askedMs = Date.now();
  try {
    return await ask();
  } catch (error) {
    // Only this says that Sui does not know it. A trade it is still settling answers "pending".
    if (!(error instanceof TransactionError) || error.reason !== "notFound") throw error;
    if (pastItsEnd(error, Math.min(askedMs, Date.now()), trade)) return "gone";
    throw error;
  }
}

/**
 * Asks Sui how an open trade ended. `onUnsure`: half a minute after its press nobody can say, so the form no longer
 * waits; the look goes on until it settles or nobody is there.
 */
async function settleOpenTrade(ask: () => Promise<TradeSettlement>, trade: OpenTrade, wanted: () => boolean, onUnsure: () => void): Promise<TradeLook> {
  // A clock that was set back since must not make the form wait longer.
  const sentMs = Math.min(trade.atMs, Date.now());
  const look = () => lookAtTrade(ask, trade);
  // Another tab may be on it.
  await new Promise((resolve) => setTimeout(resolve, sentMs + OWN_FORM_MS - Date.now()));
  if (!wanted()) return "pending";
  const first = await look().catch(() => "pending" as const);
  const now = first === "pending" ? await followTrade(look, wanted, sentMs + LOST_ANSWER_MS - Date.now()) : first;
  if (now !== "pending" || !wanted()) return now;
  onUnsure();
  return followTrade(look, wanted);
}

/** A trade of this side may still go through, so another one could be the second. */
export const mayRepeat = (last: LastTrade | null, side: TradeDirection) => last?.now === "unsure" && (last.both === true || last.side === side);

/** The side a form of `side` warns about: its own first. */
export const openSide = (last: LastTrade, side: TradeDirection): TradeDirection => mayRepeat(last, side) ? side : last.side;
