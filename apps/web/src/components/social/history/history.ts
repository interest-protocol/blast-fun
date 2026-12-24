import { HISTORY_LIMIT, recordSchema, type HistoryRecord, type HistoryAction } from "@blast/core/web/contracts/history.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/web/contracts/portfolio.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { fdvOf } from "@blast/core/modules/social/prices/valuation.ts";
import { exactNumber, exactText } from "@blast/core/web/exact-amount.ts";
import { ago, signPct } from "@blast/core/web/format.ts";
import { coinAtPrice } from "../coin-home/live-market.ts";

export function guestRecords(raw: string | null): HistoryRecord[] {
  if (!raw || raw.length > 150_000) return [];
  try {
    return recordSchema.array().max(HISTORY_LIMIT * 2).parse(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function updateHistory(records: HistoryRecord[], change: HistoryAction, at: number) {
  if (change.action === "clear") return [];
  if (change.action === "remove") return records.filter(row => row.visit.key !== change.key);
  const { visit } = change;
  let count = 0;
  return [{ visit, at }, ...records.filter(row => row.visit.key !== visit.key &&
    ((row.visit.kind === "coin") !== (visit.kind === "coin") || ++count < HISTORY_LIMIT))];
}

export function historyQuote(coin: HomeCoin, price: Parameters<typeof coinAtPrice>[1], asOf: number, now: number) {
  if (price === null || (!price && "retainedMarketAsOf" in coin) ||
    (coin.presale_id && coin.lifecycle !== "migrated") || coin.curve?.lifecycle === "opening_round" ||
    (price?.fresh_until_ms != null && now >= price.fresh_until_ms) ||
    now - Math.max(asOf, price?.as_of_ms ?? 0) > PORTFOLIO_PRICE_MAX_AGE_MS) return null;
  const row = coinAtPrice(coin, price);
  if (!row.price_as_of_ms || !row.price_usd || !(Number(row.price_usd) > 0)) return null;
  const cap = row.mobile_market?.market_cap_usd ?? fdvOf(row.price_usd, row.live_inputs?.circulating_supply ?? null, row.decimals);
  // Quiet pools keep their last trade. Show its age even when the page itself just refreshed.
  const quiet = now - row.price_as_of_ms > PORTFOLIO_PRICE_MAX_AGE_MS ? ago(row.price_as_of_ms, now) : null;
  return { price: row.price_usd, cap, icon: row.icon_url, quiet };
}

/** A pool's price can run past a hundred digits, more than a saved visit takes. Keeps the 17 a number holds, written out, so a tiny price stays itself. */
export function visitPrice(price: string): string | null {
  const kept = exactNumber(Number(price));
  return kept && exactText(kept);
}

const compactChange = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2, signDisplay: "always" });

export function sinceVisit(price: string | null, baseline: string | null): Readonly<{ text: string; tone: "up" | "down" | null }> | null {
  const bps = changeBps(price, baseline);
  if (bps === null || !Number.isFinite(bps)) return null;
  const text = Math.abs(bps) >= 1_000_000
    ? compactChange.format(bps / 100) + "%"
    : bps === 0 ? "0%" : signPct(bps / 100);
  if (bps === 0) return { text, tone: null };
  return { text, tone: bps > 0 ? "up" : "down" };
}
