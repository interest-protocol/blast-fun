import { normalizeStructTag } from "@mysten/sui/utils";
import { coreCoin, SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { receiptTimeline } from "./wallet-research.ts";

type Groups = ReturnType<typeof receiptTimeline>;
type Coin = { type: string; symbol: string; label: string; receipts: Groups };

function canonical(type: string) {
  try { return normalizeStructTag(type); } catch { return type; }
}

/** Filter the trade pair, excluding the common SUI quote and incidental credits.
 * Keep the whole receipt, even when several fills refer to the same asset. */
export function receiptCoins(groups: Groups) {
  const aliases = new Map<string, string>();
  const coins = new Map<string, Coin>();
  function add(group: Groups[number], raw: string, ticker?: string | null) {
    if (!raw) return;
    const type = aliases.get(raw) ?? canonical(raw);
    aliases.set(raw, type);
    if (type === SUI_POOL_QUOTE.coinType) return;
    let coin = coins.get(type);
    if (!coin) {
      const known = coreCoin(type);
      const symbol = known?.symbol ?? (ticker?.trim().slice(0, 20) || "Unlisted");
      coin = { type, symbol, label: symbol, receipts: [] };
      coins.set(type, coin);
    }
    if (coin.receipts.at(-1) !== group) coin.receipts.push(group);
  }
  for (const group of groups) {
    for (const fill of group.fills) {
      add(group, fill.coin_type, fill.symbol);
      add(group, fill.quote_type, fill.quote_symbol);
    }
    if (group.route) {
      add(group, group.route.input.coin_type);
      add(group, group.route.output.coin_type);
    }
  }
  // Different Move types can even share an abbreviated package and ticker.
  const symbols = new Set<string>();
  const duplicates = new Set<string>();
  for (const { symbol } of coins.values()) {
    if (symbols.has(symbol)) duplicates.add(symbol);
    symbols.add(symbol);
  }
  const counts = new Map<string, number>();
  for (const coin of coins.values()) {
    if (duplicates.has(coin.symbol) || coin.symbol === "Unlisted") coin.label += " · …" + coin.type.split("::")[0]!.slice(-6);
    const n = (counts.get(coin.label) ?? 0) + 1;
    counts.set(coin.label, n);
    if (n > 1) coin.label += " (" + n + ")";
  }
  return coins;
}
