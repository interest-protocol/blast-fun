import { TransactionError } from "@mysten/sui/client";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { readBrowserStorage, removeBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { followTrade, LOST_ANSWER_MS } from "#web/components/social/trade/trade-settlement.ts";
import type { TradeLook, TradeSettlement } from "#web/components/social/trade/trade-kit.ts";

import type { TradeDirection } from "./curve-adapter";

/** A trade that was signed and that nobody has said the end of yet. */
export type OpenTrade = Readonly<{
  digest: string;
  side: TradeDirection;
  atMs: number;
  untilMs: number;
  /** A one-tap trade: its own coin says the end, also after a reload (`sent-trades.ts`), so a form stays quiet. */
  tapped?: boolean;
}>;

type Place = Readonly<{ launchId: string; address: string }>;

/**
 * How long a trade can still go through. Blast's gas is held for two minutes, and Sui can be ten minutes behind; one
 * the wallet pays for itself stays valid until the next epoch ends.
 */
const SPONSORED_MS = 15 * 60_000;
const OWN_GAS_MS = 48 * 60 * 60_000;
export const lastMoment = (sentMs: number, sponsored: boolean): number => sentMs + (sponsored ? SPONSORED_MS : OWN_GAS_MS);

/** How long the form that sent it has to say the end itself. */
const OWN_FORM_MS = 4_000;

const PREFIX = "blast:open-trade:v1:";
const walletKey = (address: string) => `${PREFIX}${normalizeSuiAddress(address)}:`;
const keyOf = ({ launchId, address }: Place) => walletKey(address) + launchId;
/** The trades nobody has to look for in this tab: their own form is still on them, or their end is known. */
const attended = new Set<string>();
const listeners = new Set<() => void>();
const changed = () => { for (const listener of listeners) listener(); };

/** What storage could not take, because the browser blocks it or it is full: this page still knows. */
const unwritten = new Map<string, readonly OpenTrade[]>();
/** The digests whose end is known while storage cannot drop them. */
const over = new Set<string>();

function storedTrades(key: string): readonly OpenTrade[] {
  try {
    const kept: unknown = JSON.parse(readBrowserStorage("local", key) ?? "[]");
    return Array.isArray(kept) ? kept.filter(isOpenTrade) : [];
  } catch {
    return [];
  }
}

function openTrades(place: Place): readonly OpenTrade[] {
  const key = keyOf(place), here = unwritten.get(key) ?? [];
  return [...storedTrades(key).filter(({ digest }) => !here.some((trade) => trade.digest === digest)), ...here].filter(({ digest }) => !over.has(digest));
}

function keepTrades(key: string, trades: readonly OpenTrade[]): boolean {
  if (trades.length === 0) removeBrowserStorage("local", key);
  const kept = trades.length === 0 ? storedTrades(key).length === 0 : writeBrowserStorage("local", key, JSON.stringify(trades));
  if (kept) unwritten.delete(key);
  else unwritten.set(key, trades);
  return kept;
}

/** The launches on whose curves this wallet has a trade that nobody has said the end of. */
function launchesOf(address: string): readonly string[] {
  const start = walletKey(address);
  return [...new Set([...storedKeys(), ...unwritten.keys()])].filter((key) => key.startsWith(start)).map((key) => key.slice(start.length));
}

function storedKeys(): readonly string[] {
  try {
    return Object.keys(window.localStorage);
  } catch {
    return [];
  }
}

function isOpenTrade(kept: unknown): kept is OpenTrade {
  const { digest, side, atMs, untilMs } = (kept ?? {}) as Partial<OpenTrade>;
  return typeof digest === "string" && (side === "buy" || side === "sell") && typeof atMs === "number" && typeof untilMs === "number";
}

/** Written before the trade is sent, so a reload or another tab knows of it. */
export function keepOpenTrade(place: Place, { sponsored, ...sent }: Pick<OpenTrade, "digest" | "side" | "tapped"> & Readonly<{ sponsored: boolean }>, atMs = Date.now()): void {
  attended.add(sent.digest);
  const trade: OpenTrade = { ...sent, atMs, untilMs: lastMoment(atMs, sponsored) };
  over.delete(sent.digest);
  keepTrades(keyOf(place), [...openTrades(place), trade]);
  changed();
}

/** Its form has gone, or no longer waits for it. */
export function leaveOpenTrade(digest: string): void {
  if (attended.delete(digest)) changed();
}

/** Its end is known. Whether it was still open: whoever closes it says how it ended. */
export function dropOpenTrade(place: Place, digest: string): boolean {
  attended.add(digest);
  const trades = openTrades(place);
  const others = trades.filter((trade) => trade.digest !== digest);
  if (!keepTrades(keyOf(place), others)) over.add(digest);
  changed();
  return others.length < trades.length;
}

/** The open trades no form of this tab is on, the oldest first. */
export function leftOpen(place: Place): readonly OpenTrade[] {
  return openTrades(place).filter(({ digest }) => !attended.has(digest));
}

/**
 * Whether a curve's form of this wallet sent a trade that may still go through, whichever coin it is on. No clock ends
 * it: the shell asks for its end from any page (`resume-sent.ts`). `own`: the form of this launch speaks for its own trade.
 */
export function hasOpenCurveTrade(address: string, own?: string): boolean {
  return launchesOf(address).some((launchId) => (launchId === own ? leftOpen : openTrades)({ launchId, address }).some(({ tapped }) => !tapped));
}

const unsought = (place: Place) => leftOpen(place).filter(({ digest, tapped }) => !tapped && !looks.get(digest)?.wanted());

/** Whether any wallet has a trade on a curve that no form is on and nobody looks for. */
export function anyUnsoughtTrade(): boolean {
  return [...storedKeys(), ...unwritten.keys()].filter((key) => key.startsWith(PREFIX)).some((key) => {
    const [address = "", launchId = ""] = key.slice(PREFIX.length).split(/:(.*)/s);
    return unsought({ address, launchId }).length > 0;
  });
}

/** Hears a change made here, and one made in another tab. */
export function onOpenTrade(listener: () => void): () => void {
  const elsewhere = ({ key }: StorageEvent) => { if (key == null || key.startsWith("blast:")) listener(); };
  listeners.add(listener);
  window.addEventListener("storage", elsewhere);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", elsewhere);
  };
}

type Look = { readonly wanted: () => boolean; unsure: boolean; tell: Tell };
/** The looks of this tab, one for each trade whoever asks. A look goes on when its form closes or the trader leaves the page. */
const looks = new Map<string, Look>();

/** Whether the look for a trade has gone on for so long that a form no longer waits for it. */
export const lookIsUnsure = (digest: string): boolean => looks.get(digest)?.unsure === true;

type Tell = (trade: OpenTrade, end: "confirmed" | "failed") => void;

/** Looks for each open trade of a coin that no form is on, while the viewer is the same, and tells its end once. Its own page knows the coin, so its words come before the shell's. */
export function lookForOpenTrades(place: Place, settlement: (digest: string) => Promise<TradeSettlement>, sameViewer: () => boolean, tell: Tell): void {
  for (const trade of leftOpen(place)) {
    const look = looks.get(trade.digest);
    if (look?.wanted()) look.tell = tell;
    else void lookFor(place, trade, () => settlement(trade.digest), sameViewer, tell);
  }
}

/** Looks for the wallet's trades on every curve that nobody looks for yet, whatever page is open. */
export function lookForWalletTrades(address: string, settlement: (digest: string) => Promise<TradeSettlement>, sameViewer: () => boolean, tell: Tell): void {
  for (const launchId of launchesOf(address)) {
    const place = { launchId, address };
    for (const trade of unsought(place)) void lookFor(place, trade, () => settlement(trade.digest), sameViewer, tell);
  }
}

async function lookFor(place: Place, trade: OpenTrade, ask: () => Promise<TradeSettlement>, sameViewer: () => boolean, tell: Tell): Promise<void> {
  // Another tab, or its own form, may close it first.
  const wanted = () => sameViewer() && openTrades(place).some(({ digest }) => digest === trade.digest);
  const look: Look = { wanted, unsure: false, tell };
  const unsure = () => { look.unsure = true; changed(); };
  looks.set(trade.digest, look);
  const end = await settleOpenTrade(ask, trade, wanted, unsure);
  // The viewer left: the trade stays open for the day they are back.
  if (end === "pending" || !wanted()) return unsure();
  looks.delete(trade.digest);
  if (dropOpenTrade(place, trade.digest) && end !== "gone" && !trade.tapped) look.tell(trade, end);
}

/**
 * One look at a sent trade. `gone`: Sui does not know it, and answered so after the last moment it could go through. A
 * look without an answer proves nothing: it throws, and the trade stays open.
 */
export async function lookAtTrade(ask: () => Promise<TradeSettlement>, untilMs: number): Promise<TradeLook> {
  const over = Date.now() > untilMs;
  try {
    return await ask();
  } catch (error) {
    // Only this says that Sui does not know it. A trade it is still settling answers "pending".
    if (over && error instanceof TransactionError && error.reason === "notFound") return "gone";
    throw error;
  }
}

/**
 * Asks Sui how an open trade ended. `onUnsure`: half a minute after its press nobody can say, so the form no longer
 * waits; the look goes on until it settles or nobody is there.
 */
async function settleOpenTrade(ask: () => Promise<TradeSettlement>, { atMs, untilMs }: OpenTrade, wanted: () => boolean, onUnsure: () => void): Promise<TradeLook> {
  // A clock that was set back since must not make the form wait longer.
  const sentMs = Math.min(atMs, Date.now());
  const look = () => lookAtTrade(ask, untilMs);
  // Another tab may be on it.
  await new Promise((resolve) => setTimeout(resolve, sentMs + OWN_FORM_MS - Date.now()));
  if (!wanted()) return "pending";
  const first = await look().catch(() => "pending" as const);
  const now = first === "pending" ? await followTrade(look, wanted, sentMs + LOST_ANSWER_MS - Date.now()) : first;
  if (now !== "pending" || !wanted()) return now;
  onUnsure();
  return followTrade(look, wanted);
}
