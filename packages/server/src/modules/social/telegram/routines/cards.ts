import { spot, curvePriceText } from "../price.ts";
import { exactDecimal } from "@blast/core/lib/exact-amount.ts";
import type { BotReply } from "../bot.ts";
import type { Market, Quote } from "../market.ts";
import { encodeId } from "./parse.ts";
import type { Coin, Routine, RoutineInput } from "./types.ts";

export const button = (text: string, data: string) => ({ text, data });
export const menu = [
  button("Watchlist", "r:watchlist"),
  button("Review alerts", "r:list"),
  button("Home", "home"),
];
export const expired = {
  text: "This plan is no longer available. Review your active plans.",
  buttons: [menu],
};
export const help =
  "Try “watch CAT”, “buy 1 SUI of CAT every day” or “alert me when CAT is below 0.0001 SUI”.";
const label = (coin: Coin) => "$" + coin.symbol.slice(0, 20) + " · …" + coin.launchId.slice(-6);
const view = (coin: Coin) => button("Open " + label(coin), "coin:" + encodeId(coin.launchId));
const stop = (routine: Routine) => button("Stop " + label(routine), "r:cancel:" + routine.id);

export function watchlist(coins: Coin[], page: number): BotReply {
  if (!coins.length) return { text: "Your watchlist is empty. Try “watch CAT”.", buttons: [menu] };
  const pageSize = 8;
  const last = Math.floor((coins.length - 1) / pageSize);
  const index = Math.min(page, last);
  const rows = coins
    .slice(index * pageSize, (index + 1) * pageSize)
    .map((coin) => [view(coin), button("Remove", "r:unwatch:" + encodeId(coin.launchId))]);
  const nav = [];
  if (index > 0) nav.push(button("Previous", "r:watchlist:" + (index - 1)));
  if (index < last) nav.push(button("Next", "r:watchlist:" + (index + 1)));
  if (nav.length) rows.push(nav);
  return {
    text: "Watchlist · " + coins.length + "\nOpen a coin for its latest Blast data.",
    buttons: [...rows, menu],
  };
}

function interval(minutes: number) {
  for (const [unit, scale] of [
    ["week", 10080],
    ["day", 1440],
    ["hour", 60],
    ["minute", 1],
  ] as const) {
    if (minutes % scale) continue;
    const count = minutes / scale;
    return count === 1 ? unit : count + " " + unit + "s";
  }
}

function summary(plan: RoutineInput) {
  return plan.kind === "dca"
    ? "Review a " + plan.amount + " SUI buy every " + interval(plan.intervalMinutes)
    : "Once when the price is " + plan.direction + " " + plan.price + " SUI";
}

const next = (plan: Routine) =>
  new Date(plan.nextAtMs).toISOString().slice(0, 16).replace("T", " ") + " UTC";

export function plans(items: Routine[]): BotReply {
  if (!items.length)
    return { text: "No active alerts or DCA reminders.\n" + help, buttons: [menu] };
  const lines = items.map(
    (item, i) => i + 1 + ". " + label(item) + "\n" + summary(item) + "\nNext check " + next(item),
  );
  const buttons = items.map((item, i) => [
    button("Stop " + (i + 1) + " · " + label(item), "r:cancel:" + item.id),
  ]);
  return {
    text: "Alerts and DCA reminders\n\n" + lines.join("\n\n") + "\n\nNo automatic trades.",
    buttons: [...buttons, menu],
  };
}

export function triggered(market: Market, plan: RoutineInput & { kind: "price" }) {
  const price = exactDecimal(plan.price);
  if (!price?.n) return false;
  const actual = spot(market);
  const delta = actual.numerator * 10n ** BigInt(price.scale) - actual.denominator * price.n;
  return plan.direction === "above" ? delta > 0n : delta < 0n;
}

export function details(market: Market, quote?: Quote) {
  const lines = ["$" + market.symbol + " · Blast / SUI", market.coinType];
  if (quote) {
    lines.push(
      "Spend " + quote.input + " SUI",
      "Estimated " + quote.output + " " + market.symbol,
      "Minimum " + quote.minimum + " · 1% slippage",
      "Fee " + quote.fee + " · Gas excluded",
    );
  } else {
    lines.push("Curve price " + curvePriceText(market) + " SUI per token");
  }
  return [...lines, "Checkpoint " + market.checkpoint].join("\n");
}

export function draftCard(plan: Routine, description: string): BotReply {
  const timing =
    plan.kind === "price"
      ? "Checked about once a minute while your plan is active."
      : "Each reminder brings a fresh estimate. No automatic purchases.";
  return {
    text: [
      "Review plan",
      summary(plan),
      timing,
      "",
      description,
      "",
      "Nothing scheduled yet. Approve within 5 minutes.",
    ].join("\n"),
    buttons: [
      [
        button(plan.kind === "dca" ? "Start reminders" : "Set alert", "r:approve:" + plan.id),
        button("Cancel", "r:cancel:" + plan.id),
      ],
    ],
  };
}

export function approved(plan: Routine): BotReply {
  return {
    text: [label(plan), summary(plan), "Next check " + next(plan), "No automatic trades."].join(
      "\n",
    ),
    buttons: [[stop(plan)], menu],
  };
}

export function notice(plan: Routine, description: string): BotReply {
  if (plan.kind === "price")
    return {
      text: "Price alert · " + summary(plan) + "\n" + description + "\nAlert complete.",
      buttons: [[view(plan)], menu],
    };
  return {
    text: "DCA reminder · " + summary(plan) + "\n" + description + "\nNo order placed.",
    buttons: [[button("Refresh buy preview", "r:preview:" + plan.id), stop(plan)], menu],
  };
}
