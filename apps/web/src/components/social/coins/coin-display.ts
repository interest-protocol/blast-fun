import { coreCoin, coinDisplayAlias } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { normalizeStructTag } from "@mysten/sui/utils";
import { CREATE_TEST_SUI_QUOTE_TYPE, createQuoteOf } from "@blast/core/web/contracts/create.ts";

/** Display aliases belong to an exact asset, never to a copied ticker. */
export function coinDisplay(coinType: string, symbol: string, name: string, network = "mainnet") {
  const alias = network === "mainnet" && coinDisplayAlias(coinType);
  if (alias) return { symbol: alias.symbol, name: alias.name };
  try {
    if (network === "mainnet" && normalizeStructTag(coinType) === normalizeStructTag(CREATE_TEST_SUI_QUOTE_TYPE))
      return { symbol: "TSUI", name: "Test SUI" };
  } catch { /* Unrecognized identities keep their supplied metadata. */ }
  return { symbol, name };
}

/** Use the registered ticker for amounts. Only an unlisted type lacks a catalog label. */
export function typeSymbol(coinType: string): string {
  const known = createQuoteOf(coinType) ?? coreCoin(coinType);
  if (known) return coinDisplay(coinType, known.symbol, known.name).symbol;
  return coinType.split("::").at(-1) ?? coinType;
}

/** Ticker labels use a single word. Use the coin identifier or role when no ticker fits. */
export function shortTicker(symbol: string | null): string | undefined {
  const ticker = symbol?.trim();
  return ticker && !/\s/.test(ticker) ? ticker : undefined;
}

export function shortCoinType(coinType: string): string {
  const [address, ...rest] = coinType.split("::");
  return [shortAddress(address), ...rest].join("::");
}
