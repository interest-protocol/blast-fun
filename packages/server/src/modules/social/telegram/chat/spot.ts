import { exactText } from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import { listedCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";

import type { BotReply } from "../bot.ts";
import type { Venues } from "../venues/index.ts";
import { home } from "./cards.ts";

type Request = { query: string; amount: string };

export function spotRequest(text: string): Request | null {
  const cmd = /^\/quote (\S+) (\d{1,11}(?:\.\d{1,9})?)$/.exec(text);
  if (cmd) return { query: cmd[1], amount: cmd[2] };
  const ask =
    /^(?:can you )?quote (\d{1,11}(?:\.\d{1,9})?) sui (?:for|of|to) \$?([\w:]+)(?: via aftermath)?[?!.]?$/i.exec(
      text,
    );
  return ask ? { query: ask[2], amount: ask[1] } : null;
}

// A ticker is a shortcut into the curated mainnet directory only. Never infer
// decimals from the token name, a language model or a routing provider.
function resolve(query: string) {
  const exact = COIN_TYPE.test(query);
  const known = listedCoins().filter((coin) =>
    exact ? coin.coinType === query : coin.symbol.toLowerCase() === query.toLowerCase(),
  );
  if (known.length === 1) return known[0];
  return exact ? { coinType: query, decimals: null, symbol: null } : null;
}

export async function spotCard(
  venues: Pick<Venues, "aftermath" | "read">,
  { query, amount }: Request,
): Promise<BotReply> {
  try {
    const asset = resolve(query);
    if (!asset || asset.coinType === SUI_COIN_TYPE)
      return {
        text: "Try /quote WAL 1 or use the full mainnet coin type and an amount in SUI.",
        buttons: [home],
      };
    const route = await venues.aftermath(asset.coinType, amount);
    if (route.coinType !== asset.coinType || route.blastPools.length > 1) return unavailable;
    let decimals: number | null = asset.decimals;
    let symbol: string | null = asset.symbol;
    const [pool] = route.blastPools;
    if (pool) {
      const market = await venues.read(pool);
      if (
        market.lifecycle !== "Live" ||
        market.coinType !== route.coinType ||
        market.launchId !== pool ||
        Math.abs(Date.now() - Date.parse(market.asOf)) > 15000
      )
        return unavailable;
      decimals = market.decimals;
      symbol = market.symbol;
    }
    const output =
      decimals === null
        ? route.outputAtoms + " raw units (token decimals unverified)"
        : exactText({ n: BigInt(route.outputAtoms), scale: decimals }) + " " + symbol;
    return {
      text: [
        "Aftermath · Sui mainnet",
        route.coinType,
        route.input + " SUI → " + output,
        "Venues · " + route.protocols.join(", "),
        "Estimate only. Gas excluded. No order placed.",
      ].join("\n"),
      buttons: [home],
    };
  } catch {
    return unavailable;
  }
}
const unavailable = {
  text: "No verified route for that type and amount. No order placed.",
  buttons: [home],
};
