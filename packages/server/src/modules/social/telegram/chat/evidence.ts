import type { Venues } from "../venues/index.ts";

const capabilities = [
  "Blast on Sui. Read-only pilot. No trading, signing, or autonomous orders.",
  "Watchlists, price alerts, DCA quote reminders, launch notifications, Blast and Aftermath comparisons.",
  "Use the web settings for AI wallet access.",
].join(" ");

// Private account queries and trade requests never enter the free-text answer channel.
export function isDiscussion(text: string) {
  if (
    /\b(?:approve|sign|execute|send|transfer|withdraw|buy|sell|swap|balance|portfolio|holdings|orders?|history|subscription|status|alerts?)\b/i.test(
      text,
    )
  )
    return false;
  if (
    /^(?:show|view|list|check|find|look up|my|price|latest|recent|launches|new launches|what(?:'s| is) (?:new|the price))\b/i.test(
      text,
    )
  )
    return false;
  return true;
}

export async function publicEvidence(
  venues: Pick<Venues, "read" | "find" | "latest">,
  text: string,
  selected: string | null = null,
) {
  try {
    const symbol = /\$([a-z][a-z0-9_]{0,31})\b/i.exec(text)?.[1];
    const refersToSelection =
      selected && /\b(?:it|this (?:token|coin|launch)|that (?:token|coin|launch))\b/i.test(text);
    if (symbol || refersToSelection) {
      const matches = symbol ? await venues.find(symbol) : selected ? [{ launchId: selected }] : [];
      if (matches.length !== 1)
        return capabilities + " No unique match. Ask for the exact coin type.";
      const coin = await venues.read(matches[0].launchId);
      return (
        capabilities + " Asset on Blast: " + coin.symbol + ". Lifecycle: " + coin.lifecycle + "."
      );
    }
    if (/\b(?:new|latest|launches|trending)\b/i.test(text)) {
      const symbols = (await venues.latest()).slice(0, 6).map((coin) => coin.symbol);
      return capabilities + " Latest Blast launches: " + (symbols.join(", ") || "none verified");
    }
    return capabilities;
  } catch {
    return capabilities + " Live market data unavailable.";
  }
}
