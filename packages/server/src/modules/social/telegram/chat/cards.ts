import type { BotReply } from "../bot.ts";
import type { LaunchRef } from "../catalog.ts";

export const button = (text: string, data: string) => ({ text, data });
export const menu = [
  [button("Latest launches", "launches"), button("Launch alerts", "alerts")],
  [button("New watch", "g:menu"), button("Watchlist", "g:list")],
  [button("Watch launchpads", "g:launch"), button("My routines", "r:list")],
  [button("My balance", "balance"), button("AI wallet settings", "wallet")],
  [button("My plan", "status"), button("Examples", "home")],
];
export const home = [button("Back to Blast", "home")];
const short = (id: string) => id.slice(0, 6) + "…" + id.slice(-4);
export const encode = (id: string) => Buffer.from(id.slice(2), "hex").toString("base64url");
export const intro =
  "Blast AI · Sui\nAsk me about Sui or paste a Blast coin type. Try “quote 1 SUI of WAL”, “watch CAT”, “compare 1 SUI of CAT” or “buy 1 SUI of CAT every day”.\n\nRead only. No trades or signatures.";
export const unavailable = {
  text: "The AI provider isn’t connected. No trial started. /disconnect still works.",
};

export function choices(text: string, refs: LaunchRef[]): BotReply {
  return {
    text: refs.length
      ? text
      : "No live SUI launch found. Search covers recent Blast launches. Try a full coin type or launch ID.",
    buttons: [
      ...refs
        .slice(0, 6)
        .map((ref) => [
          button("$" + ref.symbol + " · " + short(ref.launchId), "coin:" + encode(ref.launchId)),
        ]),
      home,
    ],
  };
}
