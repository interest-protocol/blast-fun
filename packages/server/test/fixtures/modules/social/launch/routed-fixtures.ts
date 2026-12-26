/**
 * Test fixtures for a `create_launch` paid through sealed trade quotes
 * (`launch/routed-payment.ts`). Test-only: runtime code must not import this
 * file.
 *
 * - `routedQuote`: a sealed quote over the recorded SUI → USDC route, its
 *   legs retargeted to the coins a launch leg swaps.
 * - `launchTradeChain`: the offline trade chain, also describing the
 *   launchpad calls whose inputs the builder resolves (`launch::share`'s
 *   clock, `cetus::prepare`'s venue objects), so a whole routed creation
 *   builds and dry-runs offline.
 */
import type { TradeChain } from "@blast/server/modules/social/trades/chain.ts";
import type { SealedTradeQuote } from "@blast/server/modules/social/trades/quote-token.ts";
import { offlineTradeChain, replayRouter, SUI, TEST_BLAST_FEE, USDC, type ChainLog, type OfflineChainOptions } from "../trades/fixtures.ts";

export async function routedQuote(input: Readonly<{ accountId: string; sender: string; inCoin: string; outCoin: string; minOut: bigint; issuedAtMs: number; ttlMs?: number }>): Promise<SealedTradeQuote> {
  const { router } = replayRouter(undefined, TEST_BLAST_FEE);
  const found = await router.findRoute({ from: SUI, target: USDC, amount: 1_000_000_000n, byAmountIn: true });
  if (found.status !== "route") throw new Error("missing fixture route");
  const route = { ...found.route, paths: found.route.paths.map((path) => ({ ...path, from: input.inCoin, target: input.outCoin })) };
  return {
    accountId: input.accountId, sender: input.sender, side: "buy", inCoin: input.inCoin, outCoin: input.outCoin,
    amountIn: route.amountIn, amountOut: input.minOut + 1_000n, minOut: input.minOut, slippageBps: 50, priceImpactBps: 0,
    blastFeeBps: TEST_BLAST_FEE.bps, issuedAtMs: input.issuedAtMs, expiresAtMs: input.issuedAtMs + (input.ttlMs ?? 20_000), route,
  };
}

const LAUNCH_ARITY: Readonly<Record<string, number>> = { "launch::share": 3, "cetus::prepare": 7 };
const OBJECT = { reference: "mutable", body: { $kind: "datatype", datatype: { typeName: "0x2::object::UID", typeParameters: [] } } };

export function launchTradeChain(options: OfflineChainOptions = {}): TradeChain & { log: ChainLog } {
  const chain = offlineTradeChain(options);
  const core = chain.client.core as unknown as Record<string, (request: { moduleName: string; name: string }) => Promise<unknown>>;
  const swaps = core.getMoveFunction!.bind(core);
  core.getMoveFunction = async (request) => {
    const count = LAUNCH_ARITY[`${request.moduleName}::${request.name}`];
    return count === undefined ? swaps(request) : { function: { parameters: Array.from({ length: count }, () => OBJECT) } };
  };
  return chain;
}
