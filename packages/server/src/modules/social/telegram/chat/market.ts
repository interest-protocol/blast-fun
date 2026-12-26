import { parseLaunchId } from "@blast/core/lib/launchpad/launch-id.ts";

import type { BotReply, ManualRequest } from "../bot.ts";
import type { Quote } from "../market.ts";
import type { Venues } from "../venues/index.ts";
import { button, choices, encode, home } from "./cards.ts";
import type { Plan } from "./intent.ts";

type MarketAction =
  | Extract<Plan, { query: string }>
  | { kind: "compare"; query: string; amount: string };
type Remember = (grant: string, launch: string | null) => Promise<boolean>;
type VenueReads = Pick<Venues, "find" | "read" | "compare" | "preview">;

export function comparison({ callback, text }: ManualRequest): MarketAction | null {
  if (callback) {
    const id = /^compare:([\w-]{43})$/.exec(text)?.[1];
    if (!id) return null;
    const query = "0x" + Buffer.from(id, "base64url").toString("hex");
    return encode(query) === id ? { kind: "compare", query, amount: "1" } : null;
  }
  const ask = /^compare (\d{1,20}(?:\.\d{1,9})?) sui (?:of |for )?\$?(\w{1,32})[?!.]?$/i.exec(text);
  if (ask) return { kind: "compare", amount: ask[1], query: ask[2] };
  const command = /^\/compare (\S+) (\d{1,20}(?:\.\d{1,9})?)$/.exec(text);
  return command ? { kind: "compare", query: command[1], amount: command[2] } : null;
}

export function createMarketCards(venues: VenueReads, remember: Remember) {
  return async function card(action: MarketAction, grant: string): Promise<BotReply> {
    try {
      const match = await resolve(venues, action.query);
      if (typeof match !== "string") {
        await remember(grant, null);
        return match;
      }
      const { market, body } = await snapshot(venues, match, action);
      const label = "$" + market.symbol + " · Blast / SUI\n" + market.coinType;
      if (market.lifecycle !== "Live" && action.kind !== "compare") {
        await remember(grant, null);
        return {
          text: label + "\n" + market.lifecycle + " · Curve trading unavailable.",
          buttons: [home],
        };
      }
      if (!(await remember(grant, match)))
        return { text: "Couldn’t save your selection. Try again.", buttons: [home] };
      return {
        text: [label, body, "Checkpoint " + market.checkpoint].join("\n"),
        buttons: marketButtons(match),
      };
    } catch {
      await remember(grant, null);
      return {
        text: "No fresh quote for that coin and amount. Check the ID or try a smaller amount.",
        buttons: [home],
      };
    }
  };
}

async function resolve(venues: VenueReads, query: string) {
  const target = query.replace(/^\$/, "");
  const launch = parseLaunchId(target);
  if (launch) return launch;
  const matches = await venues.find(target);
  return matches.length === 1
    ? matches[0].launchId
    : choices(
        "Several launches use this ticker. Select the exact launch and check its coin type.",
        matches,
      );
}

function marketButtons(id: string) {
  const key = encode(id);
  return [
    [button("Watch", "r:watch:" + key), button("Compare 1 SUI", "compare:" + key)],
    [
      button("Buy preview · 0.1 SUI", "buy:" + key),
      button("Sell preview · 10 tokens", "sell:" + key),
    ],
    home,
  ];
}

async function snapshot(venues: VenueReads, id: string, action: MarketAction) {
  if (action.kind === "coin") {
    const market = await venues.read(id);
    return {
      market,
      body: market.priceSui
        ? "Curve price " + market.priceSui + " SUI per token"
        : market.lifecycle,
    };
  }
  if (action.kind === "compare") {
    const { market, blast, aftermath, input } = await venues.compare(id, action.amount);
    const output = (quote: Pick<Quote, "output"> | null) =>
      quote ? quote.output + " " + market.symbol : "No verified route";
    const path = aftermath ? " via " + aftermath.protocols.join(" → ") : "";
    return {
      market,
      body: [
        "Compare " + input + " SUI",
        "Blast · " + output(blast),
        "Aftermath · " + output(aftermath) + path,
        "Estimates exclude gas. No order placed.",
      ].join("\n"),
    };
  }
  const { market, quote } = await venues.preview(id, action.kind, action.amount);
  if (!quote) return { market, body: "No fresh quote for that amount. No order placed." };
  const buy = action.kind === "buy";
  const out = buy ? market.symbol : "SUI";
  return {
    market,
    body: [
      "Preview · " + (buy ? "Buy" : "Sell"),
      "Input " + quote.input + " " + (buy ? "SUI" : market.symbol),
      "Estimated output " + quote.output + " " + out,
      "Minimum " + quote.minimum + " " + out + " · 1% slippage",
      "Fee " + quote.fee + " · Gas excluded",
      "No order placed.",
    ].join("\n"),
  };
}
