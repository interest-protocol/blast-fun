import { exactDecimal, exactText } from "@blast/core/lib/exact-amount.ts";
import type { BotReply } from "../bot.ts";
import { button, home } from "../chat/cards.ts";
import type { TelegramLink } from "../store.ts";
import { ruleSchema, waitsForPrice } from "./schema.ts";
import type { Rule, SignalStore, Condition } from "./types.ts";

function trigger(c: Condition): string {
  switch (c.kind) {
    case "created":
      return "New launch created";
    case "open":
      return "Trading opens";
    case "bonded":
      return "Bonding target reached";
    case "migrated":
      return "Migration confirmed";
    case "everyTrade":
      return "Every verified buy and sell";
    case "creatorBuy":
      return "Verified creator buys";
    case "creatorSell":
      return "Verified creator sells";
    case "smartBuy":
      return "A wallet on the curated list buys";
    case "buy":
    case "sell":
      return (
        (c.kind === "buy" ? "Buys" : "Sells") +
        (c.minSui === "0" ? "" : " ≥ " + c.minSui + " SUI each")
      );
    case "buyers":
      return (
        c.count +
        " distinct buying wallets · ≥" +
        c.minSui +
        " SUI per wallet in the first " +
        c.minutes +
        "m"
      );
    case "volume":
      return "Buy + sell volume >" + c.minSui + " SUI in the first " + c.minutes + "m";
    case "drop":
    case "rise":
    case "liquidityDrop":
    case "volumeRise": {
      const metric = {
        drop: "Price falls",
        rise: "Price rises",
        liquidityDrop: "Liquidity falls",
        volumeRise: "Volume rises",
      }[c.kind];
      return (
        metric +
        " ≥" +
        c.bps / 100 +
        "% in " +
        c.minutes +
        "m" +
        (c.kind === "volumeRise" ? " vs prior window" : "")
      );
    }
    case "above":
    case "below":
      return "Price " + (c.kind === "above" ? "≥" : "≤") + " " + c.price + " SUI per token";
    case "timer":
      return "Start on approval";
  }
}

export function describe({ scope, condition, action }: Rule): string {
  const names = scope.venues
    .map((v) => ({ blast: "Blast", popular: "Popular", suipump: "SuiPump" })[v])
    .join(" + ");
  const title = scope.symbol ? "$" + scope.symbol + " · " + names : names;
  const lines = [title, trigger(condition)];
  if (action.kind !== "notify") {
    const buy = action.kind === "paperBuy";
    const unit = buy ? " SUI" : " tokens";
    const amount = exactDecimal(action.amount)!;
    const total = exactText({ ...amount, n: amount.n * BigInt(action.count) });
    lines.push(
      (buy ? "Paper buy " : "Paper sell ") +
        action.amount +
        unit +
        (action.count === 1 ? " once" : " every " + action.intervalMinutes + "m × " + action.count),
    );
    if (action.limitPrice) lines.push("Limit " + action.limitPrice + " SUI per token");
    lines.push("Total ≤" + total + unit + " · Max slippage " + action.slippageBps / 100 + "%");
  }
  return lines.join("\n");
}

export async function review(
  link: TelegramLink,
  store: SignalStore,
  rule: Rule,
): Promise<BotReply> {
  const input = ruleSchema.safeParse(rule);
  if (!input.success)
    return { text: "Check the values in your rule. Try /watch for examples.", buttons: [home] };
  const draft = await store.draft(link, input.data);
  if (!draft)
    return {
      text: "Couldn’t save this draft. Check /watchlist or retry after five minutes.",
      buttons: [home],
    };
  const paper = rule.action.kind !== "notify";
  const notes = paper
    ? [
        "Simulation only. No funds move.",
        waitsForPrice(rule)
          ? "Wait for a full quote that meets your limit. No fill is guaranteed."
          : "Skipped attempts count toward the total.",
      ]
    : ["Telegram alerts only. You can mute this in /watchlist."];
  if (!rule.scope.launchId && paper) {
    notes.push(
      rule.condition.kind === "open"
        ? "First Blast coin to open trading after approval, even if created earlier. Your alert stays on."
        : "Only the first match starts this plan.",
    );
  }
  if (["buyers", "volume"].includes(rule.condition.kind))
    notes.push("Measured from verified trading open. A wallet can make multiple purchases.");
  return {
    text: [
      "Review " + (paper ? "paper plan" : "watch"),
      describe(rule),
      rule.scope.launchId,
      "",
      ...notes,
      "Approve within 5 minutes.",
    ]
      .filter((line) => line !== undefined)
      .join("\n"),
    buttons: [
      [
        button(paper ? "Start simulation" : "Start watch", "s:approve:" + draft.id),
        button("Cancel", "s:cancel:" + draft.id),
      ],
    ],
  };
}
