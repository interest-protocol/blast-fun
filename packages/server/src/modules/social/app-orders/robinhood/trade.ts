import { AbiCoder, Interface } from "ethers";

import type { AppStopReason } from "@blast/core/modules/social/contracts/app-orders.ts";
import type { DollarAtoms, TradeAsk, TradePort } from "../chains.ts";
import type { BatchCall } from "./batch.ts";
import { tokenOf, transferCall, USDG, type RobinhoodChain } from "./chain.ts";
import type { RobinhoodNode } from "./node.ts";
import { createRouteFinder, quoteRoutes, ROUTER, swapCall, WETH, type Read, type Route } from "./routes.ts";

/** What a trade costs in gas, above what our tries on a local chain needed. It only counts Blast's cost. */
const TRADE_GAS = 450_000n;
const ONE_ETH = 10n ** 18n;
/** A split or a dividend changes how many shares one token is. No trade close to that moment. */
const SPLIT_QUIET_SECONDS = 15 * 60;
const BPS = 10_000n;

const abi = AbiCoder.defaultAbiCoder();
const token = new Interface([
  "function paused() view returns (bool)", "function uiMultiplier() view returns (uint256)",
  "function newUIMultiplier() view returns (uint256)", "function effectiveAt() view returns (uint256)",
]);
const clock = new Interface(["function getCurrentBlockTimestamp() view returns (uint256)", "function getBasefee() view returns (uint256)"]);
const MULTICALL = "0xca11bde05977b3631167028862be2a173976ca11";
const ETH_PRICE: Route = { version: 3, from: WETH, hops: [{ to: USDG, fee: 100 }] };

const number = (data: string | null) => (data === null ? null : (abi.decode(["uint256"], data)[0] as bigint));

/** Robinhood's own word on a stock: open, halted, or null when it doesn't answer. */
export type StockTrading = (address: string, signal: AbortSignal) => Promise<"open" | "halted" | null>;

type Quote = Readonly<{ route: Route; atoms: bigint; out: bigint; costUsd: DollarAtoms }>;

/** The least a sale's swap must give, so that this much is left after Blast's fee. The fee is then a fixed number. */
const beforeFee = (minReceive: bigint, feeBps: number) => (minReceive * BPS + BPS - BigInt(feeBps) - 1n) / (BPS - BigInt(feeBps));
const feeOf = (atoms: bigint, feeBps: number) => (atoms * BigInt(feeBps)) / BPS;

type Dependencies = Readonly<{ node: RobinhoodNode; chain: Pick<RobinhoodChain, "buildBatch">; stockTrading: StockTrading; feeWallet: string }>;

/** Buys and sales of coins, ETH and Robinhood's stock tokens, against USDG. */
export function createRobinhoodTrade({ node, chain, stockTrading, feeWallet }: Dependencies): TradePort {
  const findRoutes = createRouteFinder(node, USDG);

  async function quote(ask: TradeAsk, signal: AbortSignal): Promise<Quote | Readonly<{ refused: AppStopReason }>> {
    const coin = tokenOf(ask.assetId);
    if (coin === USDG) return { refused: "no_route" };
    const atoms = ask.side === "buy" ? ask.payAtoms - feeOf(ask.payAtoms, ask.feeBps) : ask.payAtoms;
    const routes = await findRoutes(coin, ask.side, signal);
    const read = (to: string, from: Interface, name: string): Read => ({ to, data: from.encodeFunctionData(name) });
    const [{ amounts, extra }, { amounts: [ethUsd] }] = await Promise.all([
      quoteRoutes(node, routes, atoms, [
        read(coin, token, "paused"), read(coin, token, "uiMultiplier"), read(coin, token, "newUIMultiplier"), read(coin, token, "effectiveAt"),
        read(MULTICALL, clock, "getCurrentBlockTimestamp"), read(MULTICALL, clock, "getBasefee"),
      ], signal),
      quoteRoutes(node, [ETH_PRICE], ONE_ETH, [], signal),
    ]);
    const [paused, multiplier, nextMultiplier, changesAt, time, baseFee] = extra.map(number);
    if (paused) return { refused: "stock_halted" };
    if (multiplier !== null && multiplier !== undefined) {
      const wait = Number((changesAt ?? 0n) - (time ?? 0n));
      if (nextMultiplier !== multiplier && Math.abs(wait) < SPLIT_QUIET_SECONDS) return { refused: "stock_halted" };
      const trading = await stockTrading(coin, signal);
      // Without an answer nobody buys, and a person can still leave.
      if (trading === "halted" || (trading === null && ask.side === "buy")) return { refused: "stock_halted" };
    }
    let best: Readonly<{ route: Route; out: bigint }> | null = null;
    amounts.forEach((out, index) => {
      if (out !== null && out > (best?.out ?? 0n)) best = { route: routes[index]!, out };
    });
    // Without the price of ETH nobody knows what this trade costs Blast.
    if (!ethUsd || !baseFee) return { refused: "network_fee_unavailable" };
    if (best === null) return { refused: "no_route" };
    const { route, out } = best as Readonly<{ route: Route; out: bigint }>;
    return { route, atoms, out, costUsd: (TRADE_GAS * baseFee * ethUsd) / ONE_ETH + 1n };
  }

  async function impact({ route, atoms, out }: Quote, signal: AbortSignal): Promise<number | null> {
    const small = atoms / 100n;
    if (small === 0n) return null;
    const { amounts: [part] } = await quoteRoutes(node, [route], small, [], signal);
    // Too few atoms say nothing about the price.
    if (!part || part < 10_000n) return null;
    return Math.max(0, Number(BPS - (out * small * BPS) / (part * atoms)));
  }

  const price: TradePort["price"] = async (ask, signal) => {
    const quoted = await quote(ask, signal);
    if ("refused" in quoted) return quoted;
    const priceImpactBps = await impact(quoted, signal);
    const least = (quoted.out * (BPS - BigInt(ask.slippageBps))) / BPS;
    if (least === 0n) return { refused: "no_route" };
    const blastCostUsd = quoted.costUsd;
    if (ask.side === "buy") {
      return { receiveAtoms: quoted.out, minReceiveAtoms: least, blastFeeUsd: feeOf(ask.payAtoms, ask.feeBps), blastCostUsd, priceImpactBps };
    }
    const minReceiveAtoms = least - feeOf(least, ask.feeBps);
    const blastFeeUsd = beforeFee(minReceiveAtoms, ask.feeBps) - minReceiveAtoms;
    return { receiveAtoms: quoted.out - blastFeeUsd, minReceiveAtoms, blastFeeUsd, blastCostUsd, priceImpactBps };
  };

  const build: TradePort["build"] = async (ask, signal) => {
    const quoted = await quote(ask, signal);
    if ("refused" in quoted) return quoted;
    const sender = ask.sender.toLowerCase();
    const coin = tokenOf(ask.assetId);
    const buys = ask.side === "buy";
    const least = buys ? ask.minReceiveAtoms : beforeFee(ask.minReceiveAtoms, ask.feeBps);
    const fee = buys ? feeOf(ask.payAtoms, ask.feeBps) : least - ask.minReceiveAtoms;
    if (quoted.out < least) return { refused: "price_changed" };
    const payFee: BatchCall[] = fee > 0n ? [transferCall(USDG, feeWallet, fee)] : [];
    const swap = [transferCall(buys ? USDG : coin, ROUTER, quoted.atoms), swapCall(quoted.route, quoted.atoms, least, sender)];
    return chain.buildBatch({
      sender,
      calls: buys ? [...payFee, ...swap] : [...swap, ...payFee],
      pay: { assetId: buys ? `robinhood:${USDG}` : ask.assetId, atoms: ask.payAtoms },
      receive: { assetId: buys ? ask.assetId : `robinhood:${USDG}`, minAtoms: ask.minReceiveAtoms, to: sender, promised: true },
    }, signal);
  };

  return { chain: "robinhood", price, build };
}
