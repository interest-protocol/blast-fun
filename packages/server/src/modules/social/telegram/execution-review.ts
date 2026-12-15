import { getBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { launchId, memeAtomicSupply } from "@interest-protocol/blast-sdk/launchpad";
import { SUI_DECIMALS } from "@mysten/sui/utils";

import { exactDecimal, exactText, unitsAt } from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import type { BotWallet, Order } from "./manual-store.ts";
import type { createBlastMarket, Market } from "./market.ts";
import { protectedMinimumOut } from "./venues/orders.ts";

export type ReviewedOrder = Order;

type Review = Pick<ReviewedOrder, "amount" | "output" | "side" | "slippageBps" | "limitPrice"> & {
  decimals: number;
  approvedBuyCap?: bigint;
};

export type ExpectedTrade = {
  coinType: string;
  launchId: string;
  decimals: number;
  side: Order["side"];
  amount: bigint;
  minimum: bigint;
  maxQuoteFeeBps?: bigint;
  address: string;
};

export type Trade = ExpectedTrade & { market: Market };

export class TradeRefusal extends Error {
  override readonly name = "TradeRefusal";
}

const maxAtoms = (1n << 64n) - 1n;
const buyCap = 1_000_000_000n;
const mainnet = launchpadDeployment(getBlastDeployment("mainnet"));

function atoms(text: string, decimals: number) {
  const value = typeof text === "string" && text.length <= 32 && exactDecimal(text);
  if (!value || !value.n || value.scale > decimals) throw new TradeRefusal("Invalid amount.");
  const amount = unitsAt(value, decimals, "floor");
  if (amount > maxAtoms) throw new TradeRefusal("Amount too large.");
  return amount;
}

// The reviewed price is SUI per whole token. Convert it once to output atoms,
// rounding any fraction up. Intermediate ratios may exceed u64.
function limitFloor(text: string, amount: bigint, decimals: number, buy: boolean) {
  const price =
    typeof text === "string" && /^[0-9]{1,20}(?:\.\d{1,38})?$/.test(text) && exactDecimal(text);
  if (!price || !price.n || price.scale > 38) throw new TradeRefusal("Invalid limit price.");
  const token = 10n ** BigInt(decimals + price.scale);
  const sui = price.n * 10n ** BigInt(SUI_DECIMALS);
  const numerator = amount * (buy ? token : sui);
  const denominator = buy ? sui : token;
  return (numerator + denominator - 1n) / denominator;
}

function bounds({ side, decimals, amount, output, slippageBps, limitPrice, approvedBuyCap }: Review) {
  if (
    (side !== "buy" && side !== "sell") ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 10 ||
    !Number.isInteger(slippageBps) ||
    slippageBps < 1 ||
    slippageBps > 1000
  ) {
    throw new TradeRefusal("Invalid trade parameters.");
  }
  const buy = side === "buy";
  const inputScale = buy ? SUI_DECIMALS : decimals;
  const scale = buy ? decimals : SUI_DECIMALS;
  const input = atoms(amount, inputScale);
  if (buy && input > (approvedBuyCap ?? buyCap)) throw new TradeRefusal("Buy exceeds the approved amount.");
  const expected = atoms(output, scale);
  const floor = limitPrice === undefined ? undefined : limitFloor(limitPrice, input, decimals, buy);
  if (floor && floor > expected) throw new TradeRefusal("Quote misses the price limit.");
  const minimum = protectedMinimumOut(expected, slippageBps, floor);
  return { input, minimum, scale };
}

export function reviewedMinimum(review: Review): string {
  const { minimum: n, scale } = bounds(review);
  return exactText({ n, scale });
}

export function current(order: ReviewedOrder) {
  const remaining = order.expiresAtMs - Date.now();
  return Number.isSafeInteger(order.expiresAtMs) && remaining > 0 && remaining <= 60_000;
}

export function checkOrder(order: ReviewedOrder, wallet: BotWallet) {
  if (
    order.mode !== "live" ||
    order.status !== "signing" ||
    order.digest !== null ||
    !current(order) ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(order.id) ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(wallet.walletId) ||
    wallet.walletId.startsWith("ai-") ||
    !SUI_OBJECT_ID_PATTERN.test(wallet.address) ||
    order.walletAddress !== wallet.address ||
    order.walletId !== wallet.walletId
  )
    throw new TradeRefusal("Order unavailable.");
}

export function expectedTrade(order: ReviewedOrder, decimals: number, approvedBuyCap?: bigint): ExpectedTrade {
  if (
    !COIN_TYPE.test(order.coinType) ||
    order.coinType === SUI_COIN_TYPE ||
    order.coinType.split("::")[2] !== order.symbol ||
    launchId(mainnet, order.coinType) !== order.launchId
  )
    throw new TradeRefusal("Launch changed.");
  const { input, minimum, scale } = bounds({ ...order, decimals, approvedBuyCap });
  if (atoms(order.minimum, scale) !== minimum) throw new TradeRefusal("Reviewed minimum changed.");
  return {
    side: order.side,
    launchId: order.launchId,
    coinType: order.coinType,
    address: order.walletAddress,
    decimals,
    amount: input,
    minimum,
  };
}

export function fresh(market: Market) {
  return Math.abs(Date.now() - Date.parse(market.asOf)) <= 15_000;
}

export async function refresh(
  markets: ReturnType<typeof createBlastMarket>,
  order: ReviewedOrder,
  approvedBuyCap?: bigint,
): Promise<Trade> {
  const market = await markets.read(order.launchId);
  const { side } = order;
  const { launch, decimals } = market;
  if (
    !fresh(market) ||
    market.lifecycle !== "Live" ||
    launch.lifecycle !== "Live" ||
    market.launchId !== order.launchId ||
    launch.objectId !== order.launchId ||
    market.symbol !== order.symbol ||
    market.coinType !== order.coinType ||
    launch.memeType !== order.coinType ||
    launch.quoteType !== SUI_COIN_TYPE ||
    !/^[1-9]\d{0,19}$/.test(market.checkpoint) ||
    launch.publicStartMs == null ||
    launch.atomicSupply !== memeAtomicSupply(decimals)
  )
    throw new TradeRefusal("Launch changed.");

  const trade = expectedTrade(order, decimals, approvedBuyCap);
  const inputScale = side === "buy" ? SUI_DECIMALS : decimals;
  const scale = side === "buy" ? decimals : SUI_DECIMALS;
  const quote = markets.quote(market, side, order.amount);
  if (atoms(quote.input, inputScale) !== trade.amount || atoms(quote.output, scale) < trade.minimum)
    throw new TradeRefusal("Price changed. Request a new quote.");
  return { ...trade, market };
}
