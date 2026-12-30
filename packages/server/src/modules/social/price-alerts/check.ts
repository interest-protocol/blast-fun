import { exactAtoms, exactText } from "@blast/core/lib/exact-amount.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import { optionalSource } from "../optional-source.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { readHistorySince, type HistoryDependencies, type SpareReads } from "./history.ts";
import { checkable, priceMarks, reachedAt, type CoinScale } from "./reach.ts";
import type { CheckedAlert, StoredAlert } from "./store.ts";

const MINUTE = 60_000;
/** A check is saved once it is this far ahead of the stored one, so a tab that polls writes a few times an hour. */
const SAVE_EVERY_MS = 15 * MINUTE;
/** Coins one request checks at a time. */
const COINS_AT_ONCE = 6;
const WAIT_MS = 20_000;
/** Days of candles one request reads at most after a long absence, over all its coins. The next request goes on from there. */
const CATCH_UP_PAGES = 24;

/** Today's coins in circulation, for past prices too: the chart draws its whole market cap line with them. */
function scaleOf({ card, circulating, quote }: ListedCoinMarket): CoinScale {
  const coins = exactAtoms(circulating, card.decimals);
  return { scale: 10 ** (card.decimals - quote.decimals), circulating: coins?.n ? Number(exactText(coins)) : null };
}

type CoinCheck = Readonly<{ checks: readonly CheckedAlert[]; upToDate: boolean }>;
const UNREAD: CoinCheck = { checks: [], upToDate: false };

function together(checked: readonly CoinCheck[]): CoinCheck {
  return { checks: checked.flatMap(({ checks }) => checks), upToDate: checked.every(({ upToDate }) => upToDate) };
}

/** Checks alerts on one coin against what was recorded since the first of them was last checked. */
async function checkSince(coin: ListedCoinMarket, alerts: readonly StoredAlert[], nowMs: number, dependencies: HistoryDependencies, spare: SpareReads): Promise<CoinCheck> {
  const history = await readHistorySince(coin, Math.min(...alerts.map(({ checkedMs }) => checkedMs)), nowMs, dependencies, spare);
  if (!history) return UNREAD;
  const marks = priceMarks(history.candles, history.quoteUsd, history.through);
  const scale = scaleOf(coin);
  // The minute it was read in is not over: the next check reads it again.
  const checkedTo = Math.floor(history.through / MINUTE) * MINUTE;
  const known = alerts.filter((alert) => checkable(alert, marks, scale));
  return {
    checks: known.map((alert) => ({
      alert,
      checkedMs: Math.max(alert.checkedMs, checkedTo),
      reachedMs: reachedAt({ ...alert, level: Number(alert.level) }, marks, scale),
    })),
    upToDate: !history.more && known.length === alerts.length,
  };
}

/**
 * Checks one coin's waiting alerts. An alert set inside a minute needs that minute second by second, which only a read
 * starting there has, so those set in one minute are checked together and apart from the rest. The candle pages are shared.
 */
async function checkCoin(coin: ListedCoinMarket, alerts: readonly StoredAlert[], nowMs: number, dependencies: HistoryDependencies, spare: SpareReads): Promise<CoinCheck> {
  const starts = Map.groupBy(alerts, ({ checkedMs }) => (checkedMs % MINUTE === 0 ? null : Math.floor(checkedMs / MINUTE)));
  return together(await Promise.all([...starts.values()].map((since) => checkSince(coin, since, nowMs, dependencies, spare))));
}

/** Checks every waiting alert, a few coins at a time. A coin whose prices do not answer is left for the next request. */
export async function checkAlerts(
  waiting: readonly StoredAlert[],
  coins: ReadonlyMap<string, ListedCoinMarket>,
  nowMs: number,
  dependencies: HistoryDependencies,
): Promise<CoinCheck> {
  const slots = createSemaphore(COINS_AT_ONCE);
  const spare = { days: CATCH_UP_PAGES };
  const checked = await Promise.all([...Map.groupBy(waiting, (alert) => alert.coin_type)].map(([coinType, alerts]) =>
    optionalSource("price_alerts", async () => {
      const coin = coins.get(coinType);
      if (!coin) return UNREAD;
      const release = await slots.acquire(WAIT_MS);
      try {
        return await checkCoin(coin, alerts, nowMs, dependencies, spare);
      } finally {
        release();
      }
    }, UNREAD)));
  return together(checked);
}

/** Whether a check is worth writing: it reached the level, or the next one would start far back or inside a minute. */
export function worthSaving({ alert, checkedMs, reachedMs }: CheckedAlert): boolean {
  return reachedMs !== null || checkedMs - alert.checkedMs >= SAVE_EVERY_MS || (alert.checkedMs % MINUTE !== 0 && checkedMs > alert.checkedMs);
}
