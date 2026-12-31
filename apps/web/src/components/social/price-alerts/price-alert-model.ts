import type { PriceAlert, PriceAlertPut, PriceAlerts } from "@blast/core/web/contracts/price-alerts.ts";

import { normalizeStructTag } from "@mysten/sui/utils";

import { exactDecimal, fixedExact, isGrouped, shiftExact } from "@blast/core/lib/exact-amount.ts";
import { levelDecimal, levelFigure } from "#web/lib/market-format.ts";
import { plotValue, type PlotScale } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";

/** What the chart shows, for an alert's line: the scale of its drawings, whether that is a market cap, and the name of the coin it trades in. */
export type AlertPlot = PlotScale & Readonly<{ marketCap: boolean; quoteSymbol: string }>;

/** The amounts one tap moves the line to, in percent of the price now. */
export const ALERT_STEPS = [-10, -5, 5, 10, 25] as const;

/** What an alert waits for, as the page says it: "$4.9623M", "$0.0050123" or "0.0021 SUI". */
export function alertLevelText({ unit, level }: Pick<PriceAlert, "unit" | "level">, quoteSymbol: string | null): string {
  if (unit !== "price_quote") return levelFigure(level, true);
  return `${levelFigure(level, false)} ${quoteSymbol ?? ""}`.trimEnd();
}

/** A value in plain digits as the server takes it: at most 18 before the point and 24 after. Null for one it would refuse. */
export function alertLevel(value: number): string | null {
  if (!Number.isFinite(value) || value < 1e-19 || value >= 1e17) return null;
  return levelDecimal(value);
}

const TYPED = /^\$?\s*(\d{1,18}(?:\.\d{0,24})?|\.\d{1,24})\s*([kmb]?)$/i;
const SHORT = { "": 0, k: 3, m: 6, b: 9 } as const;
/** Digits an amount can be shown in, whole. */
const SHOWN_DIGITS = 21;

/** One way to write an amount, so that `5.00` and `5` are the same one. Null for what is no amount above zero. */
function plainLevel(text: string, places = 0): string | null {
  const read = exactDecimal(text);
  if (!read || read.n <= 0n) return null;
  const value = shiftExact(read, -places);
  const level = fixedExact(value, Math.max(0, value.scale)).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  const digits = level.replace(".", "").replace(/^0+/, "").replace(/0+$/, "");
  return digits.length > SHOWN_DIGITS || alertLevel(Number(level)) === null ? null : level;
}

/** A level written by hand, every digit of it kept: `4,962,317`, `$4.962317M` or `0.0021`. Null for anything else, also for commas that group no thousands. */
export function typedLevel(text: string): string | null {
  const [number = ""] = /[\d.,]+/.exec(text) ?? [];
  if (number.includes(",") && !isGrouped(number)) return null;
  const [, digits, short = ""] = TYPED.exec(text.trim().replaceAll(",", "")) ?? [];
  return digits ? plainLevel(digits.replace(/^0+(?=\d)/, "").replace(/^\./, "0.").replace(/\.$/, ""), SHORT[short.toLowerCase() as keyof typeof SHORT]) : null;
}

/** One name for what an alert waits for, however its amount is written. */
export const levelKey = ({ unit, level }: Pick<PriceAlertPut, "unit" | "level">) => `${unit} ${plainLevel(level) ?? level}`;

/** Whether an alert other than `except` already waits for this. */
export const isSet = (alerts: readonly PriceAlert[], put: Pick<PriceAlertPut, "unit" | "level">, except?: string) =>
  alerts.some((alert) => alert.alert_id !== except && levelKey(alert) === levelKey(put));

const unitOf = (plot: AlertPlot): PriceAlert["unit"] => plot.marketCap ? "market_cap_usd" : plot.dollar ? "price_usd" : "price_quote";

/** The alert for a line at `value` on the plot, or for the `level` typed for it, with the price at `now`. Null where the line has no price, or stands on the price itself. */
export function alertAt(value: number, now: number, plot: AlertPlot, coinType: string, level = alertLevel(value)): PriceAlertPut | null {
  if (level === null || Number(level) === now) return null;
  return {
    coin_type: coinType,
    unit: unitOf(plot),
    direction: Number(level) > now ? "above" : "below",
    level,
  };
}

const coinName = (type: string) => type.includes("::") ? normalizeStructTag(type) : type;
/** Whether the plot counts in the coin that the alert's coin trades in. A plot that only has its name is matched by that. */
const sameQuote = ({ quote_type, quote_symbol }: PriceAlert["coin"], { quote }: AlertPlot) =>
  quote.includes("::") ? quote_type !== null && coinName(quote_type) === coinName(quote) : quote_symbol === quote;

/**
 * Where an alert's line stands on the plot; null when this view cannot tell. One on a market cap waits for a fixed price,
 * that cap over the coins there were when it was set, so its line follows the coins in circulation.
 */
export function alertValue({ unit, level, coin_count, coin }: PriceAlert, plot: AlertPlot): number | null {
  const price = Number(level) / Number(coin_count);
  return plotValue({ at: 0, price, unit: unit === "price_quote" ? "quote" : "usd", quote: sameQuote(coin, plot) ? plot.quote : "" }, plot);
}

/** How far apart two numbers of one amount can come out. */
const SAME = 1e-9;

/** The amount an alert's line stands at on this plot's axis: as it was set, or what that comes to since coins were burned or unlocked, or on another scale. */
export function alertAxisText(alert: PriceAlert, value: number, plot: AlertPlot): string {
  const unit = unitOf(plot);
  return unit === alert.unit && Math.abs(value / Number(alert.level) - 1) < SAME
    ? alertLevelText(alert, alert.coin.quote_symbol)
    : alertLevelText({ unit, level: levelDecimal(value) }, plot.quoteSymbol);
}

/** An alert no trade has reached yet. */
export const waits = ({ reached_ms }: PriceAlert) => reached_ms === null;

/** Whether a price that went from `before` to `now` met an alert that waits at `value`. */
export function crosses({ direction }: PriceAlert, value: number, before: number, now: number): boolean {
  return direction === "above" ? before < value && now >= value : before > value && now <= value;
}

/** Alerts that were reached and that no page of the account has shown yet, the oldest crossing first. */
export function unseenAlerts({ alerts }: PriceAlerts): PriceAlert[] {
  return alerts.filter((alert) => !waits(alert) && !alert.seen).sort((a, b) => a.reached_ms! - b.reached_ms!);
}

/** The list with this alert as the server now has it: in its place, or first. */
export function withAlert(held: PriceAlerts, alert: PriceAlert): PriceAlerts {
  const known = held.alerts.some(({ alert_id }) => alert_id === alert.alert_id);
  return { ...held, alerts: known ? held.alerts.map((item) => item.alert_id === alert.alert_id ? alert : item) : [alert, ...held.alerts] };
}

export function withoutAlert(held: PriceAlerts, alertId: string): PriceAlerts {
  return { ...held, alerts: held.alerts.filter(({ alert_id }) => alert_id !== alertId) };
}

/** The list after a page showed these crossings. One set again meanwhile has another number and stays unseen. */
export function withSeen(held: PriceAlerts, shown: readonly Pick<PriceAlert, "alert_id" | "set_no">[]): PriceAlerts {
  const told = new Set(shown.map(crossingKey));
  return { ...held, alerts: held.alerts.map((alert) => told.has(crossingKey(alert)) ? { ...alert, seen: true } : alert) };
}

/** Names one crossing: an alert set again has another. */
export const crossingKey = ({ alert_id, set_no }: Pick<PriceAlert, "alert_id" | "set_no">) => `${alert_id} ${set_no}`;
