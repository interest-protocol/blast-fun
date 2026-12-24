import { isValidTransactionDigest } from "@mysten/sui/utils";

/** What a wallet sent, until Sui says how it ended. Kept past a reload and shared by the browser's tabs. */
export type SentTrade = Readonly<{
  digest: string;
  sentAt: number;
  /** The coins it trades, as they are shown (`ShownTrade`). */
  coins: readonly Readonly<{ side: "buy" | "sell"; coin: string; symbol: string; amount: string; iconUrl?: string | null }>[];
  /** The wallet's own objects it uses, at the version it uses them. */
  objects: readonly Readonly<{ id: string; version: string }>[];
}>;

const prefix = "blast:sent-trades:";
/** Signed bytes run in the epoch they were made for or the next one, and an epoch is a day. */
const KEPT_MS = 3 * 24 * 60 * 60_000;

/** For a browser that blocks storage: this page still knows. */
const blocked = new Map<string, readonly SentTrade[]>();

function isSentTrade(value: unknown): value is SentTrade {
  const sent = value as Partial<SentTrade> | null;
  return typeof sent?.digest === "string" && isValidTransactionDigest(sent.digest) && typeof sent.sentAt === "number" && Date.now() - sent.sentAt < KEPT_MS
    && Array.isArray(sent.coins) && Array.isArray(sent.objects);
}

/** What this wallet sent that nobody saw end. */
export function sentTrades(wallet: string): readonly SentTrade[] {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(prefix + wallet) ?? "[]");
    if (Array.isArray(kept)) return kept.filter(isSentTrade);
  } catch { /* Blocked or changed by hand: what this page sent still counts. */ }
  return blocked.get(wallet) ?? [];
}

function keep(wallet: string, trades: readonly SentTrade[]): void {
  try {
    if (trades.length > 0) window.localStorage.setItem(prefix + wallet, JSON.stringify(trades));
    else window.localStorage.removeItem(prefix + wallet);
    blocked.delete(wallet);
  } catch {
    blocked.set(wallet, trades);
  }
}

export function saveSentTrade(wallet: string, sent: SentTrade): void {
  keep(wallet, [...sentTrades(wallet), sent]);
}

export function clearSentTrade(wallet: string, digest: string): void {
  keep(wallet, sentTrades(wallet).filter((sent) => sent.digest !== digest));
}
