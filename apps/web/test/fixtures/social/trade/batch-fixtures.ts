import type { MockTimers, TestContext } from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { TransactionError, type ClientWithCoreApi, type SuiClientTypes } from "@mysten/sui/client";
import { RpcError } from "@mysten/sui/grpc";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { TRADE_BATCH_PATH, type TradeBatchBuild, type TradeBatchRequest } from "@blast/core/modules/social/contracts/trade-batch.ts";
import type { BatchAsk, BatchDependencies } from "#web/components/social/trade/batch-send.ts";

import { fixtureCoinType, FIXTURE_SUI } from "./trade-fixtures.ts";

/** The wallet's coin object every batch here takes money from, and its version. */
export const BATCH_COIN = { objectId: normalizeSuiAddress("0xc0"), version: "7", digest: "BMwg3HvPTPQaKr9Lnk5jjNkw1bseCftzVgdaGksass4W" };
const RESERVATION = "00000000-0000-4000-8000-0000000000aa";

/** A buy of `symbol` for 1 SUI, or a sale of 1 of it. */
export function batchAsk(symbol: string, side: "buy" | "sell" = "buy"): BatchAsk {
  const coin = fixtureCoinType(symbol);
  const [inCoin, outCoin] = side === "buy" ? [FIXTURE_SUI, coin] : [coin, FIXTURE_SUI];
  return { trade: { kind: "quote", coin_type: coin, quote_id: `${side}-${symbol}` }, inCoin, amountIn: 1_000_000_000n, outCoin, minOut: 95n };
}

const kindOf = (trades: number, coin = BATCH_COIN) => ({
  ProgrammableTransaction: {
    inputs: [{ Object: { ImmOrOwnedObject: coin } }],
    commands: Array.from({ length: trades + 1 }, () => ({ SplitCoins: { coin: { GasCoin: true as const }, amounts: [] } })),
  },
});

/** The answer when Blast has no gas to give: the wallet is to pay its own. */
export const onOwnGas = (build: TradeBatchBuild): TradeBatchBuild => ({
  ...build,
  transaction: { payer: "wallet", transaction_kind_bytes: toBase64(bcs.TransactionKind.serialize(kindOf(build.trades.length)).toBytes()), expires_at_ms: Date.now() + 60_000 },
});

/** The transaction of `trades`: one command takes the money, then one per trade. */
export function batchBytes(sender: string, trades: number, nonce = 1, coin = BATCH_COIN): Uint8Array {
  return bcs.TransactionData.serialize({
    V1: {
      kind: kindOf(trades, coin),
      sender,
      gasData: { payment: [], owner: normalizeSuiAddress("0x5b"), price: 750n, budget: BigInt(nonce) },
      expiration: { None: true as const },
    },
  }).toBytes();
}

type Ran = SuiClientTypes.ExecutionStatus;
export const RAN_WELL: Ran = { success: true, error: null };
/** The transaction stopped in the trade at `index` of its batch. */
export const stoppedAt = (index: number): Ran => ({ success: false, error: { $kind: "MoveAbort", message: "", command: index + 1, MoveAbort: { abortCode: "1" } } });

/** The trade service, the wallet and Sui, as trades that leave together meet them. A test changes what each does. */
export function batchWorld(wallet: string, { signer = "privy", asks = [] }: Readonly<{ signer?: "privy" | "wallet"; asks?: readonly BatchAsk[] }> = {}) {
  const known = new Map(asks.map((ask) => [quoteOf(ask), ask]));
  const json = (body: unknown, status = 200) => Response.json(body, { status });
  const world = {
    /** The coins of each call to the trade service. */
    requests: [] as string[][],
    /** The digests the wallet was asked to sign, and those that were sent. */
    signed: [] as string[],
    sent: [] as string[],
    /** The coin objects each signed transaction takes, at their versions. */
    spends: [] as unknown[],
    moved: 0,
    /** The account that pressed is still signed in. */
    here: true,
    /** The wallet it trades with now; null while that drops out. */
    active: wallet as string | null,
    /** What it answers; a promise for one that takes its time, or never comes. */
    answer: (build: TradeBatchBuild): unknown => build,
    /** The wallet's own gas is looked up. Throws when it cannot pay. */
    gas: async (): Promise<void> => undefined,
    sign: async (): Promise<void> => undefined,
    execute: (digest: string): Response | Promise<Response> => json({ digest, effects: { status: "success" } }),
    /** How Sui ran a sent transaction; null while it does not show it. */
    outcome: (() => RAN_WELL) as (digest: string) => Ran | null,
    /** The time the node has reached. */
    nodeMs: () => Date.now(),
    /** The epoch it is in. */
    epoch: 1,
    /** What the wallet's balances did in a transaction that ran. */
    changes: [] as SuiClientTypes.BalanceChange[],
    /** The coin object as Sui has it now, and who used it last. */
    coin: { version: BATCH_COIN.version, usedBy: BATCH_COIN.digest },
    /** Nobody owns the coin object: any number of transactions may read it. */
    immutable: false,
    /** Runs before Sui answers what became of an object or of its last transaction. */
    look: (async () => undefined) as (what: "object" | "transaction", signal?: AbortSignal) => Promise<void>,
    offer(ask: BatchAsk): BatchAsk {
      known.set(quoteOf(ask), ask);
      return ask;
    },
  };

  function build({ trades }: TradeBatchRequest): TradeBatchBuild {
    return {
      sender: wallet,
      trades: trades.map((trade, index) => {
        const ask = trade.kind === "sale"
          ? { inCoin: trade.coin_type, amountIn: trade.amount, outCoin: SOCIAL_TRADE_BASE_COINS[trade.payout], minOut: trade.min_out }
          : known.get(trade.quote_id ?? "")!;
        return { coin_type: trade.coin_type, in_coin: ask.inCoin, amount_in: ask.amountIn.toString(), out_coin: ask.outCoin, expected_out: "100", min_out: ask.minOut.toString(), commands_after: trades.length - 1 - index };
      }),
      later: [],
      left_out: [],
      transaction: { payer: "blast", reservation_id: RESERVATION, transaction_bytes: toBase64(batchBytes(wallet, trades.length, world.requests.length)), expires_at_ms: Date.now() + 60_000 },
    };
  }

  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url);
    const body = JSON.parse(String(init?.body));
    if (path === TRADE_BATCH_PATH) {
      world.requests.push((body as TradeBatchRequest).trades.map((trade) => trade.coin_type));
      return json(await world.answer(build(body)));
    }
    if (!path.endsWith("/execute")) throw new Error(`unexpected ${path}`);
    const digest = world.signed.at(-1)!;
    const answer = await world.execute(digest);
    if (answer.ok) world.sent.push(digest);
    return answer;
  }) as typeof globalThis.fetch;

  const shown = (digest: string, status: Ran) => {
    const changedObjects = [{ objectId: BATCH_COIN.objectId, inputVersion: BATCH_COIN.version }];
    const transaction = { digest, checkpoint: "41", status, events: [], balanceChanges: world.changes, effects: { transactionDigest: digest, status, changedObjects } };
    return status.success ? { $kind: "Transaction", Transaction: transaction } : { $kind: "FailedTransaction", FailedTransaction: transaction };
  };
  const client = {
    core: {
      async waitForTransaction({ digest, timeout }: { digest: string; timeout: number }) {
        const status = world.outcome(digest);
        if (status) return shown(digest, status);
        await new Promise((resolve) => setTimeout(resolve, timeout));
        throw new Error("not found in time");
      },
      async getTransaction({ digest, signal }: { digest: string; signal?: AbortSignal }) {
        await world.look("transaction", signal);
        const status = digest === world.coin.usedBy ? RAN_WELL : world.outcome(digest);
        if (status) return shown(digest, status);
        throw new TransactionError("notFound", digest, { cause: new RpcError("not found", "NOT_FOUND", { "x-sui-chain-id": getBlastDeployment("mainnet").chainIdentifier, "x-sui-epoch": String(world.epoch), "x-sui-timestamp-ms": String(world.nodeMs()) }) });
      },
      async getObject({ signal }: { signal?: AbortSignal }) {
        await world.look("object", signal);
        return { object: { version: world.coin.version, previousTransaction: world.coin.usedBy, owner: world.immutable ? { $kind: "Immutable", Immutable: true } : { $kind: "AddressOwner", AddressOwner: wallet } } };
      },
      async executeTransaction({ transaction }: { transaction: Uint8Array }) {
        const digest = TransactionDataBuilder.getDigestFromBytes(transaction);
        world.sent.push(digest);
        return { $kind: "Transaction", Transaction: { digest } };
      },
      resolveTransactionPlugin: () => async (data: TransactionDataBuilder, _options: unknown, next: () => Promise<void>) => {
        await world.gas();
        Object.assign(data.gasData, { price: "750", budget: "1000000", payment: [{ ...BATCH_COIN, objectId: normalizeSuiAddress("0x6a5") }] });
        await next();
      },
    },
  } as unknown as ClientWithCoreApi;
  const sign = async (bytes: Uint8Array) => {
    world.signed.push(TransactionDataBuilder.getDigestFromBytes(bytes));
    world.spends.push(TransactionDataBuilder.fromBytes(bytes).inputs.flatMap((input) => input.Object?.ImmOrOwnedObject ?? []));
    await world.sign();
    return "c2lnbmF0dXJl";
  };
  const deps: BatchDependencies = {
    api: { getAccessToken: async () => "token", fetch },
    client: () => client,
    wallet: async () => ({ address: wallet, signer }),
    embedded: (address) => ({ fee: "sponsored", address, signTransaction: sign }),
    walletSigner: (address) => ({ fee: "wallet", address, signTransaction: async (bytes) => ({ signature: await sign(bytes), bytes: toBase64(bytes) }) }),
    moved: () => { world.moved += 1; },
    canSubmit: () => world.here,
    stillActive: (address) => world.active === null || world.active === address,
  };
  return Object.assign(world, { deps });
}

const quoteOf = ({ trade }: BatchAsk) => trade.kind === "sale" ? trade.coin_type : trade.quote_id ?? "";

/** The browser's storage, as another page left it. */
export function browserStorage(t: TestContext, left: Record<string, string> = {}, full: (key: string, value: string) => boolean = () => false) {
  const kept: Record<string, string> = { ...left };
  Object.defineProperties(kept, {
    length: { get: () => Object.keys(kept).length },
    getItem: { value: (key: string) => kept[key] ?? null },
    setItem: { value: (key: string, value: string) => { if (full(key, value)) throw new Error("QuotaExceededError"); kept[key] = value; } },
    removeItem: { value: (key: string) => { delete kept[key]; } },
  });
  const before = globalThis.window;
  globalThis.window = { localStorage: kept } as never;
  t.after(() => { globalThis.window = before; });
  return kept;
}

/** Lets `ms` of pretend time go by, and everything that waits for it happen. */
export async function pass(timers: MockTimers, ms: number): Promise<void> {
  for (let left = ms; ; left -= 50) {
    for (let turn = 0; turn < 30; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    if (left <= 0) return;
    timers.tick(Math.min(50, left));
  }
}
