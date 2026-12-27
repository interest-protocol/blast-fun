import { isValidTransactionDigest } from "@mysten/sui/utils";

import { dropOpenTrade, keepOpenTrade, lastMoment } from "#web/components/launchpad/trade/open-trade.ts";

/** What a wallet sent, until Sui says how it ended. Kept past a reload and shared by the browser's tabs. */
export type SentTrade = Readonly<{
  digest: string;
  sentAt: number;
  /** Blast pays its gas, so it cannot go through for long. */
  sponsored: boolean;
  /** The coins it trades, as they are shown (`ShownTrade`). `launchId`: the curve one trades on, whose page is told too. */
  coins: readonly Readonly<{ side: "buy" | "sell"; coin: string; symbol: string; amount: string; iconUrl?: string | null; launchId?: string }>[];
  /** One press of Sell all sent it: its coins have one message together. */
  sellAll?: true;
  /** A form's swap: after a reload the forms warn of it (`late-swaps.ts`), and nothing shows its coins. */
  swap?: true;
  /** The wallet's own objects it uses, at the version it uses them. */
  objects: readonly Readonly<{ id: string; version: string }>[];
}>;

const prefix = "blast:sent-trades:";
/** Signed bytes run in the epoch they were made for or the next one, and an epoch is a day. */
const KEPT_MS = 3 * 24 * 60 * 60_000;

/** What storage could not take, because the browser blocks it or it is full: this page still knows. */
const unwritten = new Map<string, readonly SentTrade[]>();
/** The digests whose end is known, also while storage cannot drop them. */
const over = new Set<string>();
/** The digests this page already follows. */
const followed = new Set<string>();

function isSentTrade(value: unknown): value is SentTrade {
  const sent = value as Partial<SentTrade> | null;
  return typeof sent?.digest === "string" && isValidTransactionDigest(sent.digest) && typeof sent.sentAt === "number" && Date.now() - sent.sentAt < KEPT_MS
    && Array.isArray(sent.coins) && Array.isArray(sent.objects);
}

function storedTrades(wallet: string): readonly SentTrade[] {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(prefix + wallet) ?? "[]");
    if (Array.isArray(kept)) return kept.filter(isSentTrade);
  } catch { /* Blocked or changed by hand: what this page sent still counts. */ }
  return [];
}

/** What this wallet sent that nobody saw end. */
export function sentTrades(wallet: string): readonly SentTrade[] {
  const here = unwritten.get(wallet) ?? [];
  return [...storedTrades(wallet).filter(({ digest }) => !here.some((sent) => sent.digest === digest)), ...here].filter(({ digest }) => !over.has(digest));
}

/** Whether this page sent it or found it after a reload, and its end is not known yet. */
export function wasSent(wallet: string, digest: string): boolean {
  return followed.has(digest) || sentTrades(wallet).some((sent) => sent.digest === digest);
}

/** Whether a form of this wallet sent a swap that may still land. */
export function hasSentSwap(wallet: string): boolean {
  return sentTrades(wallet).some(({ swap, sentAt, sponsored }) => swap === true && Date.now() <= lastMoment(sentAt, sponsored));
}

const listeners = new Set<() => void>();
/** Tells when this page writes down a sent trade, or knows how one ended. */
export function onSentTrades(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Whether any wallet has one, before anything is loaded to follow it. */
export function anySentTrade(): boolean {
  try {
    return Object.keys(window.localStorage).some((key) => key.startsWith(prefix) && sentTrades(key.slice(prefix.length)).length > 0);
  } catch {
    return false;
  }
}

/** The wallet's trades nobody on this page follows. Each is handed out once. */
export function adoptSentTrades(wallet: string): readonly SentTrade[] {
  const adopted = sentTrades(wallet).filter(({ digest }) => !followed.has(digest));
  for (const { digest } of adopted) followed.add(digest);
  return adopted;
}

/** Whether storage took it. */
function keep(wallet: string, trades: readonly SentTrade[]): boolean {
  try {
    if (trades.length > 0) window.localStorage.setItem(prefix + wallet, JSON.stringify(trades));
    else window.localStorage.removeItem(prefix + wallet);
    unwritten.delete(wallet);
    return true;
  } catch {
    unwritten.set(wallet, trades);
    return false;
  }
}

/** Written before it is sent. */
export function saveSentTrade(wallet: string, sent: SentTrade): void {
  const { digest, coins, sentAt, sponsored } = sent;
  followed.add(digest);
  over.delete(digest);
  keep(wallet, [...sentTrades(wallet).filter((other) => other.digest !== digest), sent]);
  for (const { launchId, side } of coins) if (launchId) keepOpenTrade({ launchId, address: wallet }, { digest, side, sponsored, tapped: true }, sentAt);
  for (const listener of listeners) listener();
}

/** Its end is known, or never will be: nobody has to look for it any more, the pages of its coins included. */
export function clearSentTrade(wallet: string, { digest, coins }: Pick<SentTrade, "digest" | "coins">): void {
  followed.delete(digest);
  over.add(digest);
  if (keep(wallet, sentTrades(wallet))) over.delete(digest);
  for (const { launchId } of coins) if (launchId) dropOpenTrade({ launchId, address: wallet }, digest);
  for (const listener of listeners) listener();
}
