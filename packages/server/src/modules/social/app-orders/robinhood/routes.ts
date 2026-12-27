import { AbiCoder, concat, dataLength, Interface, toBeHex } from "ethers";
import { LRUCache } from "lru-cache";
import { z } from "zod";

import type { BatchCall } from "./batch.ts";
import { NATIVE } from "./chain.ts";
import { hexData, type RobinhoodNode } from "./node.ts";

/**
 * Routes over Uniswap v3 and v4 on Robinhood Chain, read from the chain itself. No service in between takes a part, so
 * the only fee on top of the pools' own is Blast's.
 */
export const WETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
/** Uniswap's Universal Router 2.0, not upgradeable. The coins are sent to it and spent in one batch: no approval is left. */
export const ROUTER = "0x8876789976decbfcbbbe364623c63652db8c0904";
const QUOTER_V3 = "0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7";
const QUOTER_V4 = "0x8dc178efb8111bb0973dd9d722ebeff267c98f94";
const POOL_MANAGER = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
const STATE_VIEW = "0xf3334192d15450cdd385c8b70e03f9a6bd9e673b";
const MULTICALL = "0xca11bde05977b3631167028862be2a173976ca11";

const V3_FEES = [100, 500, 3_000, 10_000];
const V3_WETH_FEES = [100, 500];
/** The deepest pools of a coin. Anyone can open a pool, so the count has no limit of its own. */
const POOLS_KEPT = 6;
const POOLS_CACHED_MS = 60_000;

/** One hop. `v4` names a pool by its key; v3 pools are named by their fee alone. */
type Hop = Readonly<{ to: string; fee: number; tickSpacing?: number; hooks?: string }>;
export type Route = Readonly<{ version: 3 | 4; from: string; hops: readonly Hop[] }>;

const abi = AbiCoder.defaultAbiCoder();
const quoterV3 = new Interface(["function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[], uint32[], uint256)"]);
const PATH_KEY = "(address intermediateCurrency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)";
const quoterV4 = new Interface([`function quoteExactInput((address exactCurrency, ${PATH_KEY}[] path, uint128 exactAmount) params) returns (uint256 amountOut, uint256)`]);
const multicall = new Interface([
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])",
]);
const stateView = new Interface(["function getLiquidity(bytes32 poolId) view returns (uint128)"]);
const router = new Interface(["function execute(bytes commands, bytes[] inputs) payable"]);
const poolManager = new Interface([
  "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)",
]);
const INITIALIZE = poolManager.getEvent("Initialize")!.topicHash;

export type Read = Readonly<{ to: string; data: string }>;
/** Many reads in one request, all of one block. A read that reverts is null. */
export async function readMany(node: RobinhoodNode, reads: readonly Read[], signal: AbortSignal): Promise<(string | null)[]> {
  const data = multicall.encodeFunctionData("aggregate3", [reads.map((read) => ({ target: read.to, allowFailure: true, callData: read.data }))]);
  const answer = await node("eth_call", [{ to: MULTICALL, data }, "latest"], hexData, signal);
  const [results] = multicall.decodeFunctionResult("aggregate3", answer);
  return reads.map((_, index) => (results[index].success && dataLength(results[index].returnData) > 0 ? results[index].returnData : null));
}

const pathV3 = (route: Route) => concat([route.from, ...route.hops.flatMap((hop) => [toBeHex(hop.fee, 3), hop.to])]);
const pathV4 = (route: Route) => route.hops.map((hop) => ({ intermediateCurrency: hop.to, fee: hop.fee, tickSpacing: hop.tickSpacing, hooks: hop.hooks, hookData: "0x" }));

function quoteRead(route: Route, atoms: bigint): Read {
  return route.version === 3
    ? { to: QUOTER_V3, data: quoterV3.encodeFunctionData("quoteExactInput", [pathV3(route), atoms]) }
    : { to: QUOTER_V4, data: quoterV4.encodeFunctionData("quoteExactInput", [{ exactCurrency: route.from, path: pathV4(route), exactAmount: atoms }]) };
}

/** What each route gives now, by running it. Null where it can't take the amount. */
export async function quoteRoutes(node: RobinhoodNode, routes: readonly Route[], atoms: bigint, extra: readonly Read[], signal: AbortSignal) {
  const answers = await readMany(node, [...routes.map((route) => quoteRead(route, atoms)), ...extra], signal);
  return {
    amounts: routes.map((_, index) => (answers[index] === null ? null : (abi.decode(["uint256"], answers[index]!)[0] as bigint))),
    extra: answers.slice(routes.length),
  };
}

const turned = (route: Route): Route => ({
  version: route.version, from: route.hops.at(-1)!.to,
  hops: route.hops.map((hop, index) => ({ ...hop, to: route.hops[index - 1]?.to ?? route.from })).reverse(),
});

type Pool = Readonly<{ id: string; other: string; hop: Omit<Hop, "to"> }>;
const logs = z.array(z.object({ topics: z.array(hexData), data: hexData }));

export function createRouteFinder(node: RobinhoodNode, dollar: string) {
  const known = new LRUCache<string, Promise<readonly Pool[]>>({ max: 2_000, ttl: POOLS_CACHED_MS });

  async function read(token: string, others: readonly string[], signal: AbortSignal): Promise<readonly Pool[]> {
    const topic = (value: string) => abi.encode(["address"], [value]);
    const sides = await Promise.all([[topic(token), others.map(topic)], [others.map(topic), topic(token)]].map((currencies) =>
      node("eth_getLogs", [{ address: POOL_MANAGER, fromBlock: "0x0", toBlock: "latest", topics: [INITIALIZE, null, ...currencies] }], logs, signal)));
    const pools = sides.flat().map((entry): Pool => {
      const { id, currency0, currency1, fee, tickSpacing, hooks } = poolManager.parseLog(entry)!.args;
      const [first, second] = [currency0.toLowerCase(), currency1.toLowerCase()];
      return { id, other: first === token ? second : first, hop: { fee: Number(fee), tickSpacing: Number(tickSpacing), hooks: hooks.toLowerCase() } };
    });
    if (pools.length <= 1) return pools;
    const depths = await readMany(node, pools.map(({ id }) => ({ to: STATE_VIEW, data: stateView.encodeFunctionData("getLiquidity", [id]) })), signal);
    // A pool's own depth number compares only with pools of the same two coins, so each pair keeps its deepest.
    return others.flatMap((other) => pools
      .map((pool, index) => ({ pool, depth: BigInt(depths[index] ?? "0x0") }))
      .filter(({ pool, depth }) => pool.other === other && depth > 0n)
      .sort((a, b) => (a.depth < b.depth ? 1 : -1)).slice(0, POOLS_KEPT).map(({ pool }) => pool));
  }

  function poolsOf(token: string, others: readonly string[], signal: AbortSignal) {
    const cached = known.get(token);
    if (cached) return cached;
    const found = read(token, others, signal);
    known.set(token, found);
    found.catch(() => known.delete(token));
    return found;
  }

  /** Every route worth asking, from dollars to the coin or back. */
  return async function routes(token: string, side: "buy" | "sell", signal: AbortSignal): Promise<readonly Route[]> {
    const v3 = (...hops: Hop[]): Route => ({ version: 3, from: dollar, hops });
    const buys: Route[] = V3_FEES.map((fee) => v3({ to: token, fee }));
    if (token !== WETH) {
      buys.push(...V3_WETH_FEES.flatMap((first) => V3_FEES.map((fee) => v3({ to: WETH, fee: first }, { to: token, fee }))));
      const [pools, bridge] = await Promise.all([poolsOf(token, [dollar, NATIVE], signal), poolsOf(NATIVE, [dollar], signal)]);
      for (const { other, hop } of pools) {
        if (other === dollar) buys.push({ version: 4, from: dollar, hops: [{ to: token, ...hop }] });
        else if (bridge[0]) buys.push({ version: 4, from: dollar, hops: [{ to: NATIVE, ...bridge[0].hop }, { to: token, ...hop }] });
      }
    }
    return side === "buy" ? buys : buys.map(turned);
  };
}

const V3_SWAP_EXACT_IN = "0x00", V4_SWAP = "0x10";
const SWAP_EXACT_IN_SETTLE_TAKE = "0x070b0e";

/** Swaps coins that the batch has just sent to the router, straight to `recipient`, or reverts the whole batch. */
export function swapCall(route: Route, atoms: bigint, minAtoms: bigint, recipient: string): BatchCall {
  const [command, input] = route.version === 3
    ? [V3_SWAP_EXACT_IN, abi.encode(["address", "uint256", "uint256", "bytes", "bool"], [recipient, atoms, minAtoms, pathV3(route), false])]
    : [V4_SWAP, abi.encode(["bytes", "bytes[]"], [SWAP_EXACT_IN_SETTLE_TAKE, [
      abi.encode([`(address currencyIn, ${PATH_KEY}[] path, uint128 amountIn, uint128 amountOutMinimum)`], [{ currencyIn: route.from, path: pathV4(route), amountIn: atoms, amountOutMinimum: minAtoms }]),
      abi.encode(["address", "uint256", "bool"], [route.from, atoms, false]),
      // 0 takes all of it.
      abi.encode(["address", "address", "uint256"], [route.hops.at(-1)!.to, recipient, 0]),
    ]])];
  return { to: ROUTER, value: "0", data: router.encodeFunctionData("execute", [command, [input]]) };
}
