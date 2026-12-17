import { explorerAccountUrl, explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { COIN_TYPE, isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import type { Burn, Post, Trade } from "./events.ts";

export function coinUrl(post: Post) {
  return new URL(post.presale ? presalePath(post.launch) : coinPagePath(post.launch), "https://blast.fun").href;
}

export function money(raw?: string | null, compact = false) {
  if (!raw || !/^\d+(?:\.\d+)?$/.test(raw)) return;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return;
  if (value < 0.01) return "&lt;$0.01";
  return "$" + value.toLocaleString("en-US", compact && value >= 10000
    ? { notation: "compact", maximumSignificantDigits: 4 }
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function quantity(trade: Trade) {
  const { coinAtoms, coinDecimals } = trade;
  if (!coinAtoms || !/^\d+$/.test(coinAtoms) || coinDecimals == null ||
      !Number.isInteger(coinDecimals) || coinDecimals < 0 || coinDecimals > 38) return;
  const value = Number(coinAtoms) / 10 ** coinDecimals;
  if (value > 0 && Number.isFinite(value)) return value;
}

function tradeLines(trade: Trade, quote: string, ticker: string) {
  const units = quantity(trade);
  const usd = money(trade.usd);
  const value = quote && usd ? `${quote}  (${usd})` : quote || usd;
  const tokens = units && ticker ? `${units.toLocaleString("en-US", { maximumSignificantDigits: 9 })} ${ticker}` : "";
  const lines: string[] = [];
  if (value) lines.push(`💵 Spent  <b>${value}</b>`);
  if (tokens) lines.push(`🪙 Got  <b>${tokens}</b>`);
  return lines;
}

const venues = new Map([["blast_curve", "Blast"], ["cetus", "Cetus"], ["bluefin", "Bluefin"], ["aftermath", "Aftermath"]]);

function marketLines(trade: Trade, ticker: string) {
  const lines: string[] = [];
  const cap = money(trade.cap, true);
  if (cap) lines.push(`💎 Market cap  <b>${cap}</b>`);
  const units = quantity(trade);
  const price = units && money(trade.usd) ? Number(trade.usd) / units : 0;
  if (Number.isFinite(price) && price > 0) {
    lines.push(`📈 Avg price  $${price.toLocaleString("en-US", { maximumSignificantDigits: 6 })}`);
  }
  if (trade.day) {
    const { volume, buys } = trade.day;
    const total = money(volume, true);
    lines.push(`📊 24h  ${total ? total + " vol · " : ""}${buys.toLocaleString("en-US")} ${buys === 1 ? "buy" : "buys"}`);
  }
  const venue = venues.get(trade.venue ?? "");
  if (venue) lines.push(`🏦 ${venue}${ticker && trade.unit ? " · " + ticker + "/" + trade.unit : ""}`);
  return lines;
}

export function details(post: Post, quote: string, buyer = "") {
  const { trade, coinType, digest } = post;
  const ticker = post.symbol.startsWith("$") ? post.symbol.slice(1) : "";
  const blocks: string[] = [];
  if (trade) {
    blocks.push(tradeLines(trade, quote, ticker).join("\n"), marketLines(trade, ticker).join("\n"));
  }
  const links: string[] = [];
  const actor = trade?.actor;
  if (actor && isSuiAddress(actor)) {
    const again = trade?.side === "buy" && trade.day?.repeat ? " · Repeat buy (24h)" : "";
    links.push(`👤 ${buyer ? buyer + " · " : ""}<a href="${explorerAccountUrl("suivision", actor)}">${actor.slice(0, 6)}…${actor.slice(-4)}</a>${again}`);
  }
  const tx = digest && explorerTransactionUrl("suivision", digest);
  if (tx) links.push(`🔗 <a href="${tx}">Transaction ↗</a>`);
  blocks.push(links.join("  ·  "));
  if (coinType && COIN_TYPE.test(coinType)) blocks.push(`<code>${coinType}</code>`);
  return blocks.filter(Boolean).join("\n\n");
}

// The running total, only once it says more than this one burn already did.
export function burnedTotal(burn: Burn): string {
  if (!burn.total || !/^\d+$/.test(burn.total) || !/^\d+$/.test(burn.atoms) || BigInt(burn.total) <= BigInt(burn.atoms)) return "";
  return burned({ atoms: burn.total, decimals: burn.decimals });
}

// Whole coins burned, short enough for a card and a phone: 1.23M, 48,200, 0.5.
export function burned(burn: Burn): string {
  if (!/^\d+$/.test(burn.atoms)) return "";
  const digits = burn.atoms.padStart(burn.decimals + 1, "0");
  const point = digits.length - burn.decimals;
  const value = Number(`${digits.slice(0, point)}.${digits.slice(point)}`);
  if (!Number.isFinite(value) || value <= 0) return "";
  return value >= 100_000
    ? value.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 2 })
    : value.toLocaleString("en-US", { maximumSignificantDigits: 6 });
}
