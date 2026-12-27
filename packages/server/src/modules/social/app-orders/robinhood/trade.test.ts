import assert from "node:assert/strict";
import test from "node:test";
import { AbiCoder, Interface, zeroPadValue } from "ethers";

import type { BatchCall } from "./batch.ts";
import { NATIVE, USDG } from "./chain.ts";
import { createRobinhoodNode } from "./node.ts";
import { ROUTER, WETH } from "./routes.ts";
import { createRobinhoodTrade, type StockTrading } from "./trade.ts";

const COIN = `0x${"c0".repeat(20)}`, ME = `0x${"aa".repeat(20)}`, BLAST = `0x${"b1".repeat(20)}`, HOOK = `0x${"40".repeat(20)}`;
const abi = AbiCoder.defaultAbiCoder();
const multicall = new Interface(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) returns ((bool success, bytes returnData)[])"]);
const PATH = "(address intermediateCurrency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)[]";
const known = new Interface([
  "function quoteExactInput(bytes path, uint256 amountIn)", `function quoteExactInput((address exactCurrency, ${PATH} path, uint128 exactAmount) params)`,
  "function getLiquidity(bytes32)", "function paused()", "function uiMultiplier()", "function newUIMultiplier()", "function effectiveAt()",
  "function getCurrentBlockTimestamp()", "function getBasefee()", "function transfer(address to, uint256 atoms)", "function execute(bytes commands, bytes[] inputs)",
]);
const INITIALIZE = new Interface(["event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 price, int24 tick)"]);

/** One coin gives `rate` for each dollar atom, in one v3 pool and, when named, in one v4 pool against ETH. */
function market({ rate = 1_000n, v4 = false, stock = {} as Record<string, bigint>, trading = "open" as Awaited<ReturnType<StockTrading>> } = {}) {
  const state = { rate, v4 };
  const quote = (data: string): bigint | null => {
    const call = known.parseTransaction({ data })!;
    if (call.name !== "quoteExactInput") return ({ getLiquidity: 5n, getCurrentBlockTimestamp: 1_000_000n, getBasefee: 20_000_000n, ...stock })[call.name] ?? null;
    if (call.args.length === 2) {
      const path: string = call.args[0].toLowerCase(), atoms: bigint = call.args[1];
      if (path === `${WETH}000064${USDG.slice(2)}`) return 1_500_000_000n;
      if (path === `${USDG}0001f4${COIN.slice(2)}`) return atoms * state.rate;
      return path === `${COIN}0001f4${USDG.slice(2)}` ? atoms / state.rate : null;
    }
    const { path, exactAmount } = call.args[0];
    return state.v4 && path.length === 2 && path[0].intermediateCurrency === NATIVE ? exactAmount * state.rate * 2n : null;
  };
  const pool = (currency0: string, currency1: string, hooks: string) => INITIALIZE.encodeEventLog("Initialize", [zeroPadValue(currency1, 32), currency0, currency1, 3_000, 60, hooks, 1, 0]);
  const node = createRobinhoodNode("https://node.test", {}, async (_url, init) => {
    const { method, params } = JSON.parse(String(init?.body));
    if (method === "eth_getLogs") {
      const [, , first, second] = params[0].topics;
      if (!state.v4 || !([] as string[]).concat(first).includes(zeroPadValue(NATIVE, 32))) return Response.json({ result: [] });
      return Response.json({ result: second === zeroPadValue(COIN, 32) ? [pool(NATIVE, COIN, HOOK)] : [pool(NATIVE, USDG, NATIVE)] });
    }
    const [calls] = multicall.decodeFunctionData("aggregate3", params[0].data);
    const results = calls.map(({ callData }: { callData: string }) => quote(callData)).map((value: bigint | null) => [value !== null, value === null ? "0x" : abi.encode(["uint256"], [value])]);
    return Response.json({ result: multicall.encodeFunctionResult("aggregate3", [results]) });
  });
  const built: BatchCall[][] = [];
  const trade = createRobinhoodTrade({
    node, feeWallet: BLAST, stockTrading: async () => trading,
    chain: { buildBatch: async ({ calls, pay, receive }) => { built.push([...calls]); return { payload: { type: "evm_batch" }, approveByMs: 0, facts: {}, pay, receive }; } },
  });
  return { state, trade, built };
}
const signal = () => AbortSignal.timeout(5_000);
const args = ({ data }: BatchCall) => known.parseTransaction({ data })!.args;
const transfer = (call: BatchCall) => ({ token: call.to, to: args(call)[0].toLowerCase(), atoms: args(call)[1] });
const v3Swap = (call: BatchCall) => {
  const [to, atoms, least, , payerIsUser] = abi.decode(["address", "uint256", "uint256", "bytes", "bool"], args(call)[1][0]);
  return { router: call.to, to: to.toLowerCase(), atoms, least, payerIsUser };
};
const BUY = { side: "buy", assetId: `robinhood:${COIN}`, payAtoms: 20_000_000n, slippageBps: 100, feeBps: 30 } as const;
const SELL = { ...BUY, side: "sell", payAtoms: 20_000_000_000n } as const;

test("a buy takes exactly the typed dollars, and its least amount is in the swap itself", async () => {
  const { trade, built } = market();
  assert.deepEqual(await trade.price(BUY, signal()), {
    receiveAtoms: 19_940_000_000n, minReceiveAtoms: 19_740_600_000n, blastFeeUsd: 60_000n, blastCostUsd: 13_501n, priceImpactBps: 0,
  });
  await trade.build({ ...BUY, sender: ME, minReceiveAtoms: 19_740_600_000n }, signal());
  const [fee, pay, swap] = built[0]!;
  assert.deepEqual(transfer(fee!), { token: USDG, to: BLAST, atoms: 60_000n });
  assert.deepEqual(transfer(pay!), { token: USDG, to: ROUTER, atoms: 19_940_000n });
  assert.deepEqual(v3Swap(swap!), { router: ROUTER, to: ME, atoms: 19_940_000n, least: 19_740_600_000n, payerIsUser: false });
});

test("a sale leaves the least amount after the same fixed fee that the price showed", async () => {
  const { trade, built } = market();
  const price = await trade.price(SELL, signal());
  assert.ok(!("refused" in price));
  assert.deepEqual([price.minReceiveAtoms, price.blastFeeUsd, price.receiveAtoms], [19_740_600n, 59_400n, 19_940_600n]);
  await trade.build({ ...SELL, sender: ME, minReceiveAtoms: price.minReceiveAtoms }, signal());
  const [pay, swap, fee] = built[0]!;
  assert.deepEqual(transfer(pay!), { token: COIN, to: ROUTER, atoms: SELL.payAtoms });
  assert.equal(v3Swap(swap!).least, 19_800_000n);
  assert.deepEqual(transfer(fee!), { token: USDG, to: BLAST, atoms: 59_400n });
});

test("a worse price than the person saw is not built", async () => {
  const { state, trade, built } = market();
  state.rate = 980n;
  assert.deepEqual(await trade.build({ ...BUY, sender: ME, minReceiveAtoms: 19_740_600_000n }, signal()), { refused: "price_changed" });
  assert.equal(built.length, 0);
});

test("the better of the v3 and v4 routes is built", async () => {
  const { trade, built } = market({ v4: true });
  const price = await trade.price(BUY, signal());
  assert.equal("refused" in price ? price : price.receiveAtoms, 39_880_000_000n);
  await trade.build({ ...BUY, sender: ME, minReceiveAtoms: 1n }, signal());
  assert.equal(args(built[0]![2]!)[0], "0x10");
});

test("a stock stops when it is paused, halted or near a split; without an answer only a sale goes on", async () => {
  const stock = { uiMultiplier: 10n, newUIMultiplier: 10n, effectiveAt: 0n };
  const refused = async (options: Parameters<typeof market>[0], ask: typeof BUY | typeof SELL = BUY) => {
    const price = await market(options).trade.price(ask, signal());
    return "refused" in price ? price.refused : null;
  };
  assert.equal(await refused({ stock }), null);
  assert.equal(await refused({ stock: { ...stock, paused: 1n } }), "stock_halted");
  assert.equal(await refused({ stock, trading: "halted" }), "stock_halted");
  assert.equal(await refused({ stock: { ...stock, newUIMultiplier: 20n, effectiveAt: 1_000_060n } }), "stock_halted");
  assert.equal(await refused({ stock, trading: null }), "stock_halted");
  assert.equal(await refused({ stock, trading: null }, SELL), null);
});
