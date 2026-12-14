import { getBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { launchId as deriveLaunch, memeAtomicSupply } from "@interest-protocol/blast-sdk/launchpad";

import {
  compareExact,
  divideExact,
  exactDecimal,
  exactText,
} from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE, isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { reviewedMinimum } from "../execution-review.ts";
import type { Order } from "../manual-store.ts";
import type { createBlastMarket, Market } from "../market.ts";
import type { TelegramLink } from "../store.ts";

const mainnet = launchpadDeployment(getBlastDeployment("mainnet"));

export type Markets = ReturnType<typeof createBlastMarket>;
export type Terms = Pick<Order, "amount" | "symbol" | "launchId" | "output" | "minimum"> & {
  coinType: string;
  slippageBps: number;
};
export type PaperOrder = Order & Terms & { walletAddress: string; mode: "paper"; side: "buy" };

export const amounts = ["0.1", "0.5", "1"];
export const tolerances = [50, 100, 200];
export const fresh = (asOf: string) => Math.abs(Date.now() - Date.parse(asOf)) <= 15_000;

export function average({ amount, output }: Terms): string {
  const spend = exactDecimal(amount);
  const tokens = exactDecimal(output);
  const price = spend && tokens && divideExact(spend, tokens);
  if (!price?.n) {
    throw new RangeError("Invalid paper quote");
  }
  return exactText(price);
}

export async function readLaunch(markets: Markets, launchId: string) {
  const coin = await markets.read(launchId);
  if (
    coin.launchId !== launchId ||
    coin.launch.objectId !== launchId ||
    coin.lifecycle !== "Live" ||
    coin.launch.lifecycle !== "Live" ||
    !COIN_TYPE.test(coin.coinType) ||
    coin.coinType === SUI_COIN_TYPE ||
    coin.launch.quoteType !== SUI_COIN_TYPE ||
    coin.launch.memeType !== coin.coinType ||
    coin.coinType.split("::")[2] !== coin.symbol ||
    deriveLaunch(mainnet, coin.coinType) !== launchId ||
    coin.launch.publicStartMs == null ||
    coin.launch.atomicSupply !== memeAtomicSupply(coin.decimals) ||
    !/^[1-9]\d{0,19}$/.test(coin.checkpoint) ||
    !fresh(coin.asOf)
  ) {
    return null;
  }
  return coin;
}

export function preview(
  markets: Markets,
  coin: Market,
  amount: string,
  slippageBps: number,
): Terms | null {
  if (!amounts.includes(amount) || !tolerances.includes(slippageBps) || !fresh(coin.asOf)) {
    return null;
  }
  const { input, output } = markets.quote(coin, "buy", amount);
  if (input !== amount) {
    return null;
  }
  const { decimals, coinType, symbol, launchId } = coin;
  const minimum = reviewedMinimum({ side: "buy", amount, output, decimals, slippageBps });
  return { amount, output, minimum, slippageBps, coinType, symbol, launchId };
}

export function isPaper<S extends "open" | "reviewed" | "simulating">(
  order: Order | null,
  link: TelegramLink,
  id: string,
  status: S,
): order is PaperOrder & { status: S } {
  return (
    !!order &&
    order.id === id &&
    order.status === status &&
    order.mode === "paper" &&
    order.side === "buy" &&
    order.digest === null &&
    order.simulation === undefined &&
    order.limitPrice == null &&
    isSuiAddress(order.walletAddress) &&
    order.walletAddress !== link.address &&
    order.walletId === "ai-" + link.accountId &&
    isSuiAddress(order.launchId) &&
    typeof order.coinType === "string" &&
    COIN_TYPE.test(order.coinType) &&
    order.coinType.endsWith("::" + order.symbol) &&
    amounts.includes(order.amount) &&
    typeof order.slippageBps === "number" &&
    tolerances.includes(order.slippageBps) &&
    Number.isSafeInteger(order.expiresAtMs) &&
    order.expiresAtMs > Date.now() &&
    order.expiresAtMs <= Date.now() + 60_000
  );
}

export function sameTerms(a: Terms, b: Terms) {
  return (
    a.launchId === b.launchId &&
    a.coinType === b.coinType &&
    a.symbol === b.symbol &&
    a.amount === b.amount &&
    a.output === b.output &&
    a.minimum === b.minimum &&
    a.slippageBps === b.slippageBps
  );
}

export function withinTolerance(original: PaperOrder, current: Terms, decimals: number) {
  const floor = reviewedMinimum({
    amount: original.amount,
    output: original.output,
    side: "buy",
    slippageBps: original.slippageBps,
    decimals,
  });
  const expected = exactDecimal(floor);
  const output = exactDecimal(current.output);
  return (
    original.minimum === floor &&
    original.coinType === current.coinType &&
    original.symbol === current.symbol &&
    original.launchId === current.launchId &&
    current.amount === original.amount &&
    !!expected?.n &&
    !!output?.n &&
    compareExact(output, expected) >= 0
  );
}
