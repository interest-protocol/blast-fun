import { autoEligible } from "./schema.ts";
import type { BotReply } from "../bot.ts";
import type { LaunchRef } from "../catalog.ts";
import { button, encode, home } from "../chat/cards.ts";
import type { Market } from "../market.ts";
import { canStillTrigger, padKey, padName, pads, signals, supported } from "./guide-input.ts";
import { describe } from "./review.ts";
import type { SavedRule, Scope, Venue } from "./types.ts";

const back = [button("Watchlist", "g:list"), button("Examples", "g:examples")];
const add = [button("Add a watch", "g:menu"), button("Examples", "g:examples")];
const examples = [
  "Watch CAT",
  "Watch Blast and SuiPump",
  "Watch Blast for 2 unique buyers of at least 100 SUI each in the first 10m",
  "Watch CAT for sells of at least 50 SUI",
  "Watch CAT for volume up 10% in 5 minutes",
  "Watch CAT for price above 0.0001 SUI",
  "Watch CAT for 100 SUI volume in the first 5 minutes",
];
const paper = [
  "Buy 1 SUI of CAT every day 5 times with 1% slippage",
  "Limit sell 10 CAT at 0.1 SUI with 1% slippage",
  "If CAT drops 10% in 5 minutes, buy 10 SUI every minute 6 times with 1% slippage",
].join("\n");
const identity = (id: string) => id.slice(0, 6) + "…" + id.slice(-6);
const venueNames = (venues: Venue[]) => venues.map((v) => padName[v]).join(" + ");

export const guideHome: BotReply = {
  text: "What do you want to watch?\n\nSend “watch CAT” for a coin or choose one or more launchpads. You’ll review each signal before it starts.",
  buttons: [
    [button("Choose launchpads", "g:launch"), button("Latest coins", "launches")],
    back,
    home,
  ],
};

export const guideExamples: BotReply = {
  text: "Try a watch\n\n" + examples.join("\n") + "\n\nPaper trades only\n" + paper,
  buttons: [
    [button("Watch Blast", "g:select:b"), button("Choose pads", "g:launch")],
    [button("Watchlist", "g:list")],
    home,
  ],
};

export function choosePads(venues: Venue[]): BotReply {
  const toggles = pads.map((v) => {
    const next = venues.includes(v) ? venues.filter((other) => other !== v) : [...venues, v];
    return button((venues.includes(v) ? "✓ " : "") + padName[v], "g:pads:" + padKey(next));
  });
  const selected = venues.length ? venueNames(venues) : "Choose one or more launchpads";
  const next = venues.length ? [[button("Choose signals", "g:select:" + padKey(venues))]] : [];
  return {
    text:
      selected +
      "\nTap a pad to add or remove it. Only SUI pairs with a verified feed are covered.",
    buttons: [toggles, [button("All three", "g:pads:bsp")], ...next, back],
  };
}

export function disambiguate(matches: LaunchRef[]): BotReply {
  if (!matches.length)
    return {
      text: "I couldn’t find this coin among recent live Blast launches. Try “watch” followed by the full coin type or launch ID.",
      buttons: [back],
    };
  return {
    text: "Several launches share this ticker. Pick the exact launch, check its coin type, then choose a signal.",
    buttons: [
      ...matches
        .slice(0, 10)
        .map((match) => [
          button(
            "$" + match.symbol.slice(0, 24) + " · " + identity(match.launchId),
            "r:watch:" + encode(match.launchId),
          ),
        ]),
      back,
    ],
  };
}

export function chooseSignal(
  scope: Scope,
  coinType?: string,
  lifecycle?: Market["lifecycle"],
): BotReply {
  const { venues, launchId } = scope;
  const key = launchId ? encode(launchId) : padKey(venues);
  const choice = (label: string, type: keyof typeof signals) =>
    supported(venues, signals[type].kind) && canStillTrigger(signals[type].kind, lifecycle)
      ? button(label, "g:" + type + ":" + key)
      : null;
  const title = launchId ? "$" + scope.symbol + " · Blast\n" + coinType : venueNames(venues);
  if (lifecycle === "MigrationReady") {
    return {
      text: title + "\n\nTrading on the curve has ended. I can alert you when migration completes.",
      buttons: [[button("Migration confirmed", "g:migrate:" + key)], back],
    };
  }
  const heading = [title, "", "Which signal should I send? Add more after each review."];
  if (!launchId) heading.push("Every trade across a whole pad can get noisy.");
  const rows = [];
  if (!launchId) rows.push([choice("New launches", "new"), button("Change pads", "g:pads:" + key)]);
  if (venues.some((v) => v !== "blast"))
    heading.push("Choose Blast alone for price and signals measured from trading open.");
  rows.push(
    [choice("Opened", "open"), choice("Bonded", "bond"), choice("Migrated", "migrate")],
    [choice("Every trade", "all"), choice("Buys", "buy"), choice("Sells", "sell")],
    [choice("Creator buys", "devbuy"), choice("Creator sells", "devsell")],
    [choice("Tracked wallets", "smart"), choice("Liquidity −20% · 10m", "liquidity")],
    [choice("Price +10% · 5m", "up"), choice("Price −10% · 5m", "down")],
    [
      choice("Volume >100 SUI · first 10m", "volume"),
      choice("Volume +10% · 5m", "growth"),
      choice("Volume 2× · 5m", "double"),
    ],
    [choice("2 buyers · ≥100 SUI each · first 10m", "early")],
    back,
  );
  heading.push("Creator signals need verified wallet data. Tracked wallets use a curated list.");
  return {
    text: heading.join("\n"),
    buttons: rows.map((row) => row.filter((b) => b !== null)).filter((row) => row.length > 0),
  };
}

function label(rule: SavedRule) {
  const { scope } = rule;
  if (scope.launchId)
    return "$" + (scope.symbol ?? "Coin").slice(0, 24) + " · " + identity(scope.launchId);
  return venueNames(scope.venues);
}

function controls(rule: SavedRule) {
  const toggle =
    rule.state === "paused"
      ? button("Resume", "g:resume:" + rule.id)
      : button("Pause", "g:pause:" + rule.id);
  return [toggle, button("Stop", "g:stop:" + rule.id)];
}

export function watchlist(items: SavedRule[]): BotReply {
  if (!items.length)
    return {
      text: "Your watchlist is empty. Try “watch CAT” or choose a launchpad.\n/saved · Previously saved coins",
      buttons: [add, home],
    };
  const lines = items.slice(0, 10).map((item, index) => {
    const action = item.action.kind === "notify" ? "Alert" : "Paper trade";
    return (
      index +
      1 +
      ". " +
      label(item) +
      " · " +
      action +
      " · " +
      item.state +
      "\n" +
      describe(item).split("\n").slice(1).join("\n").slice(0, 255)
    );
  });
  const rows = items
    .slice(0, 10)
    .map((item, index) => [button("View " + (index + 1), "g:view:" + item.id), ...controls(item)]);
  return {
    text: "Watchlist\n\n" + lines.join("\n\n") + "\n\n/saved · Previously saved coins",
    buttons: [...rows, add, home],
  };
}

export function detail(rule: SavedRule): BotReply {
  const rows = [controls(rule), [button("Add another signal", "g:more:" + rule.id)]];
  if (autoEligible(rule)) {
    rows.push([button("Set up paper auto-buy", "s:auto:" + rule.id)]);
  }
  return {
    text: [rule.state, describe(rule), rule.scope.launchId].filter(Boolean).join("\n"),
    buttons: [...rows, back],
  };
}
