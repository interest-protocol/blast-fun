import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { blastTradeFeeAtoms } from "@blast/core/lib/blast-trade-fee.ts";
import { SUI_COIN_TYPE as SUI, USDC_COIN_TYPE as USDC } from "@blast/core/lib/sui/coin-types.ts";
import { APP_CONTRACTS } from "@blast/core/modules/sponsor/app-contracts.ts";
import type { TradeAsk } from "@blast/server/modules/social/app-orders/chains.ts";
import { createSuiGas } from "@blast/server/modules/social/app-orders/sui/gas.ts";
import { PAD_KINDS } from "@blast/server/modules/social/app-orders/sui/pads/contracts.ts";
import { createPadTrades } from "@blast/server/modules/social/app-orders/sui/pads/trades.ts";
import { createSuiSwap } from "@blast/server/modules/social/app-orders/sui/swap.ts";
import type { TradeRoute, TradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";
import type { TradeChain, TradeSimulationResult } from "@blast/server/modules/social/trades/chain.ts";
import { SUI_MAINNET_CHAIN_IDENTIFIER } from "../../../../../../core/test/fixtures/modules/presale/deployment/fixtures.ts";
import { AGGREGATOR_PACKAGE, offlineTradeChain, replayRouter, simulationAbort, simulationSuccess } from "../trades/fixtures.ts";

const { receiver, parts_per_million: ppm } = APP_CONTRACTS.get(2)!.sui.blast_fee;
export const FEE = { bps: ppm / 100, ppm, receiver };
/** Nobody's wallet. */
export const WALLET = `0x${"a7".repeat(32)}`;
export const NOW = Date.parse("2026-12-27T23:40:00Z");

const suipump = { graduated: false, paused: false, anti_bot_delay: 0 };
const popular = { params: { trade_fee_bps: "100" }, status: 0 };

/**
 * One live curve of each kind, as mainnet had it on 27 December 2026. `sold` is what the sample
 * sales sell, and `usdc` what Cetus answered then for the SUI that the curve gives for it.
 */
export const CURVES = {
  popular_sui: {
    kind: PAD_KINDS[0]!, launchId: "0x12f3d71af73339878d1e609234151ac572677218219803d57339d5980845842f", shared: "1034393283",
    coinType: "0xf164f63613c39ebc2a9f313049c0ef955c1c20a40b9bca7296f3d3c6378b01fd::paperhand::PAPERHAND",
    json: { ...popular, virtual_sui: "1689189189189", virtual_tokens: "1070270270270270", x: "1781917081577", y: "1014575250859162", token_reserve: "744304980588892", created_ms: "1791049626227", snipe_window_ms: "48370" },
    sold: 5_000_000_000_000n, usdc: 4_852_921n,
  },
  popular_usdc: {
    kind: PAD_KINDS[1]!, launchId: "0xceae43bfeeb093584f29850e768c5d44ccaa160ee6d3ff016972f1f0899959ad", shared: "1026624271",
    coinType: "0xf9f056e2af55c53e73c68d40a023bba83436513693854120b3dc5722b76c60a1::pine::PINE",
    json: { ...popular, virtual_quote: "1689189189", virtual_tokens: "1070270270270270", x: "1691179190", y: "1069010889920930", token_reserve: "798740619650660", created_ms: "1790676494553", snipe_window_ms: "37885" },
    sold: 600_000_000_000n, usdc: 0n,
  },
  suipump_first: {
    kind: PAD_KINDS[2]!, launchId: "0x15ad347988f6df416db5a46d35f578fdafbee8b1a1d056e9950a619bc2396235", shared: "968335515",
    coinType: "0xc31ac634400fb3290aaaa4cd95e2d0002280859a000e25bf82c7f6393b3d14d2::template::TEMPLATE",
    json: { ...suipump, sui_reserve: "917218160772", token_reserve: "614097403038834", created_at_ms: "1787212896446", current_grad_threshold: "9000000000000", version: "2", price_config_id: "0xbc65b661e413cc59e06f44d9170a23dc30481cf7c9751ddbc6dc9552f09364ed" },
    sold: 4_000_000_000_000n, usdc: 13_177_802n,
  },
  suipump_second: {
    kind: PAD_KINDS[3]!, launchId: "0x140cc3817c5caf469ae0ec90de53cedfa594c2c074a15ea8e2ae9bcb3c178c3a", shared: "1032617621",
    coinType: "0x9fbd4b32c7c71fb9464013d450c2768d65ff4bde71dcea76db25af1e25dccd2d::suipump::SUIPUMP",
    json: { ...suipump, anti_bot_delay: 15, sui_reserve: "345799651569", token_reserve: "721507802847826", created_at_ms: "1790953367502", current_grad_threshold: "11667677927189", version: "3", price_config_id: "0xaebff66fd224e4fefae2426b5cdb30c6e5c488dce5ec34a730246e8b91d44ff9" },
    sold: 5_000_000_000_000n, usdc: 13_098_156n,
  },
  suipump_third: {
    kind: PAD_KINDS[4]!, launchId: "0x6fc85368e5899a836b85eebbcc34c0532713cde5a133bddb955e74feb1465713", shared: "1140420195",
    coinType: "0x3d6e0c2b30a8fd785030e8f476a776542e586da4e7a757f051c02575d25cc55d::suipump::SUIPUMP",
    json: { ...suipump, sui_reserve: "211215633582", token_reserve: "750518841709597", created_at_ms: "1797021767527", current_grad_threshold: "11910357815442", version: "3", price_config_id: "0xb3e2b3afaad92555a62b26559ab5ff69ee295fa618fdc1971d37f96dce51ddfc" },
    sold: 5_000_000_000_000n, usdc: 12_365_365n,
  },
} as const;
export type CurveName = keyof typeof CURVES;
export const CURVE_NAMES = Object.keys(CURVES) as CurveName[];

/** Made-up coin objects of the wallet: what it pays with, and what it holds of the curve's coin. */
const coinObject = (seed: string) => ({ objectId: `0x${seed.repeat(32)}`, version: "11", digest: "11111111111111111111111111111111", balance: "50000000000000" });
export const USDC_COIN = coinObject("c1");
export const PAD_COIN = coinObject("c2");
const POOL = "0x51e883ba7c0b566a26cbc8a94cd33eb0abd418a77cc1e60ad22fd9b1f29cd2ab";
/** Where the pool, Cetus's settings and its partner object became shared. */
const SHARED_AT: Readonly<Record<string, string>> = {
  [POOL]: "376543995",
  "0xdaa46292632c3c4d8f31f23ea0f9b36a28ff3677e9684980e4438403a67a3d8f": "1574190",
  "0x639b5e433da31739e800cd085f356e64cae222966d0f1b11bd9dc76b322ff58b": "319549282",
};
const SPONSOR = `0x${"5e".repeat(32)}`;

/** What Cetus answered on 27 December 2026 for 20 USDC, and for each sale's SUI. Any other amount gets the first one's rate. */
function route(from: string, amountIn: bigint, usdc: bigint): TradeRoute {
  const gross = from === USDC ? 35_617_217_585n * amountIn / 20_000_000n : usdc;
  const blastFee = blastTradeFeeAtoms(gross, from === USDC ? FEE : null);
  return {
    requestId: "sample", amountIn, amountOut: gross - blastFee, blastFee, aggregatorPackage: AGGREGATOR_PACKAGE, deviationRatio: null,
    paths: [{
      poolId: POOL, direction: from === USDC, provider: "CETUS", from, target: from === USDC ? SUI : USDC, feeRate: "0.0005", amountIn, amountOut: gross,
      publishedAt: "0x256bdef56e37720bd8521ffcb484d1e5605909abb1eec7ba09b822f059b735d1",
    }],
  };
}

type Flags = Readonly<{ sellOnly?: boolean; phase?: number; vested?: boolean; taxBps?: number; snipeStartMs?: number }>;
export type PadWorldOptions = Readonly<{
  curve?: Readonly<Record<string, unknown>>;
  flags?: Flags;
  /** What the launchpad's upgrade cap names, when it is not the package we know. */
  published?: string;
  followUpgrades?: boolean;
  /** What aborts in the dry run: the listed package, once the launchpad switched it off, or the swap beside it. */
  switchedOff?: "launchpad" | "swap";
  /** Whether the newer package takes another argument for a sale. */
  otherCalls?: boolean;
  buying?: Readonly<{ popular: boolean; suipump: boolean }>;
  dryRun?: TradeSimulationResult;
  held?: bigint;
}>;

/** One live curve, offline, with the wallet's coins and the swap's price. */
export function padWorld(name: CurveName, options: PadWorldOptions = {}) {
  const { kind, launchId, shared, coinType, json, usdc } = CURVES[name];
  const offline = offlineTradeChain({ simulation: (bytes) => {
    if (options.dryRun) return options.dryRun;
    const { commands } = bcs.TransactionData.parse(bytes).V1!.kind.ProgrammableTransaction!;
    const command = commands.findIndex(({ MoveCall: call }) => call && (options.switchedOff === "swap" ? call.module === "router" : call.package === kind.packageId));
    if (!options.switchedOff || command === -1) return simulationSuccess();
    const refused = simulationAbort(commands[command]!.MoveCall!.package, commands[command]!.MoveCall!.module, 1);
    refused.FailedTransaction!.effects!.status.error!.command = command;
    return refused;
  } });
  const coins: Readonly<Record<string, typeof USDC_COIN>> = { [USDC]: USDC_COIN, [coinType]: PAD_COIN };
  const { flags = {} } = options;
  const known: Readonly<Record<string, object>> = {
    [launchId]: {
      owner: { $kind: "Shared", Shared: { initialSharedVersion: shared } }, json: { ...json, ...options.curve },
      type: `${kind.type}<${coinType}${kind.namesQuote ? `, ${USDC}` : ""}>`,
    },
    [kind.upgradeCap]: { json: { package: options.published ?? kind.packageId } },
  };
  const core = {
    ...offline.client.core,
    getBalance: async ({ owner, coinType: type = SUI }: { owner: string; coinType?: string }) => {
      const balance = owner === WALLET ? coins[type]?.balance ?? "0" : "0";
      return { balance: { coinType: type, balance, coinBalance: balance, addressBalance: "0" } };
    },
    listCoins: async ({ coinType: type }: { coinType: string }) => ({
      objects: coins[type] ? [{ ...coins[type], type: `0x2::coin::Coin<${type}>` }] : [], hasNextPage: false, cursor: null,
    }),
    getObjects: async ({ objectIds }: { objectIds: string[] }) => ({
      objects: objectIds.map((objectId) => ({
        objectId, version: "9", digest: PAD_COIN.digest, owner: { $kind: "Shared", Shared: { initialSharedVersion: SHARED_AT[objectId] ?? "1" } }, ...known[objectId],
      })),
    }),
    // Cetus takes its settings and the clock without changing them; of a curve's own objects only the clock is looked up.
    getMoveFunction: async (input: { packageId: string; moduleName: string; name: string }) => {
      const object = { body: { $kind: "datatype", datatype: { typeName: "0x2::object::UID", typeParameters: [] } } };
      if (input.moduleName === kind.module) {
        const count = kind.pad === "popular" ? { buy: 9, sell: 8 } : { buy: 6, sell: 4 };
        const length = count[input.name as keyof typeof count] + (options.otherCalls && input.name === "sell" && input.packageId === options.published ? 1 : 0);
        return { function: { parameters: Array.from({ length }, (_, at) => ({ ...object, reference: at === length - 1 ? "immutable" : "mutable" })) } };
      }
      const answer = await (offline.client.core.getMoveFunction as unknown as (asked: typeof input) => Promise<{ function: { parameters: { reference: string }[] } }>)(input);
      const parameters = answer.function.parameters.map((parameter, at) => (input.moduleName === "cetus" && (at === 1 || at === 6) ? { ...parameter, reference: "immutable" } : parameter));
      return { function: { ...answer.function, parameters } };
    },
    simulateTransaction: async () => ({
      commandResults: [
        bcs.bool().serialize(flags.sellOnly ?? false), bcs.u8().serialize(flags.phase ?? 0), bcs.bool().serialize(flags.vested ?? false),
        bcs.u64().serialize(flags.taxBps ?? 0), bcs.u64().serialize(flags.snipeStartMs ?? Number((json as { created_ms?: string }).created_ms ?? 0)),
      ].map((value) => ({ returnValues: [{ bcs: value.toBytes() }], mutatedReferences: [] })),
    }),
  };
  const chain: TradeChain = {
    ...offline,
    client: { core } as unknown as ClientWithCoreApi,
    balance: async (_owner, type) => options.held ?? BigInt(coins[type]?.balance ?? 0),
  };
  const router = (fee?: typeof FEE): TradeRouter =>
    ({ ...replayRouter(undefined, fee).router, findRoute: async ({ from, amount }) => ({ status: "route", route: route(from, amount, usdc) }) });
  const reserved: Uint8Array[] = [];
  const sponsorBatch = async ({ kindBytes, sender }: { kindBytes: Uint8Array; sender: string }) => {
    reserved.push(kindBytes);
    const bytes = TransactionDataBuilder.fromKindBytes(kindBytes).build({ overrides: {
      sender, gasData: { budget: "50000000", price: "750", owner: SPONSOR, payment: [{ objectId: `0x${"6a".repeat(32)}`, version: "7", digest: PAD_COIN.digest }] },
      expiration: { $kind: "ValidDuring", ValidDuring: { minEpoch: "900", maxEpoch: "901", minTimestamp: null, maxTimestamp: null, chain: SUI_MAINNET_CHAIN_IDENTIFIER, nonce: 7 } },
    } });
    return { reservation_id: "r1", transaction_bytes: toBase64(bytes), expires_at_ms: NOW + 60_000 };
  };
  const now = () => NOW;
  const trades = createPadTrades({
    batch: () => ({ chain, router: router(FEE), now }),
    freeRouter: () => router(),
    swap: createSuiSwap({ now, coins: async (types) => new Map(types.map((type) => [type, { coinType: type, symbol: "X", decimals: 6, usdPrice: null, presaleId: null, aftermathPool: null }])) }),
    launchOf: async (type) => (type === coinType ? launchId : null),
    followUpgrades: () => options.followUpgrades ?? false,
    buying: () => options.buying ?? { popular: true, suipump: true },
    gas: createSuiGas({ sponsor: () => ({ sponsor: sponsorBatch, sponsorBatch }), ownerOf: async () => "did:privy:me", now }),
  });
  const ask = (side: TradeAsk["side"], change: Partial<TradeAsk> = {}): TradeAsk => ({
    side, assetId: `sui:${coinType}`, payAtoms: side === "buy" ? 20_000_000n : CURVES[name].sold, slippageBps: 300, feeBps: side === "buy" ? FEE.bps : 0, contractsVersion: 2, ...change,
  });
  return { trades, ask, reserved, log: offline.log };
}
