import { isValidTransactionDigest } from "@mysten/sui/utils";

import { dropOpenTrade, keepOpenTrade, lateOpenTrade, openTradeGrowth, type Bounds, type TradeEnd } from "#web/components/launchpad/trade/open-trade.ts";
import { browserHasRoom, browserLists } from "#web/lib/browser-storage.ts";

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
  /** Other forms it could be repeated in: X sold for Y is a sale of X too. */
  also?: readonly Readonly<{ side: "buy" | "sell"; coin: string }>[];
}> & Pick<Bounds, "objects"> & Partial<Bounds>;

const prefix = "blast:sent-trades:";
/** Signed bytes run in the epoch they were made for or the next one, and an epoch is a day. */
const KEPT_MS = 3 * 24 * 60 * 60_000;

const kept = browserLists(isSentTrade, (sent) => ({ ...sent, lastEpoch: undefined }));
/** The digests this page already follows. */
const followed = new Set<string>();

function isSentTrade(value: unknown): value is SentTrade {
  const sent = value as Partial<SentTrade> | null;
  return typeof sent?.digest === "string" && isValidTransactionDigest(sent.digest) && typeof sent.sentAt === "number" && Date.now() - sent.sentAt < KEPT_MS
    && Array.isArray(sent.coins) && Array.isArray(sent.objects);
}

/** What this wallet sent that nobody saw end. */
export const sentTrades = (wallet: string): readonly SentTrade[] => kept.read(prefix + wallet);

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

/** Where the forms of a coin look for its trades: its pool's, and its curve's while it is on one. */
const placesOf = (address: string, { coins, also = [] }: Pick<SentTrade, "coins" | "also">) => [
  ...coins.flatMap(({ side, coin, launchId }) => [coin, ...(launchId ? [launchId] : [])].map((each) => ({ side, place: { coin: each, address } }))),
  ...also.map(({ side, coin }) => ({ side, place: { coin, address } })),
];

/** What each press sent, by its key. Kept apart from what the press answers: whatever breaks on the way back, the trade is known. */
const pressed = new Map<string, string>();
export const sentByPress = (key: string): string | undefined => pressed.get(key);
/** The presses whose form has gone. */
const left = new Set<string>();
/** The form of this press has gone: the next form of the coin waits for its trade. */
export function leavePress(key: string): void {
  left.add(key);
  const digest = pressed.get(key);
  if (digest) lateOpenTrade(digest);
}

/** What the forms of its coins keep of it. What proves that a trade can never run is in the wallet's record. That one is read for days only, and a trade the wallet pays for may have no last epoch, so the forms keep its proof too. */
function formRecords(wallet: string, sent: SentTrade) {
  const { digest, sponsored, objects, lastEpoch } = sent;
  const proof = sponsored ? {} : { objects, lastEpoch };
  return placesOf(wallet, sent).map(({ place, side }) => ({ place, trade: { digest, side, sponsored, ...proof, tapped: true } }));
}

const withSentTrade = (wallet: string, sent: SentTrade) => [...sentTrades(wallet).filter(({ digest }) => digest !== sent.digest), sent];

/**
 * Whether the browser has room for all that `saveSentTrade` writes. With less, a sale of several coins could be known
 * after a reload for some of them only.
 */
export const roomForSentTrade = (wallet: string, sent: SentTrade): boolean => browserHasRoom(
  formRecords(wallet, sent).reduce((sum, { place, trade }) => sum + openTradeGrowth(place, trade, sent.sentAt), kept.growth(prefix + wallet, withSentTrade(wallet, sent))),
);

/** Written before it is sent. False when the browser did not take all of it, so a reload could forget the trade, or some of its coins. */
export function saveSentTrade(wallet: string, sent: SentTrade, press?: string): boolean {
  const { digest, sentAt } = sent;
  if (press) pressed.set(press, digest);
  followed.add(digest);
  // The coins' forms first, for a storage that is nearly full.
  const written = formRecords(wallet, sent).map(({ place, trade }) => keepOpenTrade(place, trade, sentAt));
  written.push(kept.write(prefix + wallet, withSentTrade(wallet, sent)));
  if (press && left.has(press)) lateOpenTrade(digest);
  return !written.includes(false);
}

/** Its end is known, or never will be: nobody has to look for it any more, the pages of its coins included. */
export function clearSentTrade(wallet: string, { digest, ...sent }: SentTrade, end?: TradeEnd): void {
  kept.write(prefix + wallet, sentTrades(wallet).filter((one) => one.digest !== digest));
  for (const { place } of placesOf(wallet, sent)) dropOpenTrade(place, digest, end);
}
