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
/** The digests this page already follows. */
const followed = new Set<string>();

function isSentTrade(value: unknown): value is SentTrade {
  const sent = value as Partial<SentTrade> | null;
  return typeof sent?.digest === "string" && isValidTransactionDigest(sent.digest) && typeof sent.sentAt === "number" && Date.now() - sent.sentAt < KEPT_MS
    && Array.isArray(sent.coins) && Array.isArray(sent.objects);
}

function sentTrades(wallet: string): readonly SentTrade[] {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(prefix + wallet) ?? "[]");
    if (Array.isArray(kept)) return kept.filter(isSentTrade);
  } catch { /* Blocked or changed by hand: what this page sent still counts. */ }
  return blocked.get(wallet) ?? [];
}

/** Whether any wallet has one, before anything is loaded to follow it. */
export function anySentTrade(): boolean {
  try {
    return Object.keys(window.localStorage).some((key) => key.startsWith(prefix));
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
  followed.add(sent.digest);
  keep(wallet, [...sentTrades(wallet), sent]);
}

export function clearSentTrade(wallet: string, digest: string): void {
  keep(wallet, sentTrades(wallet).filter((sent) => sent.digest !== digest));
}
