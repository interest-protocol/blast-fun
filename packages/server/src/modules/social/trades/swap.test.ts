import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import type { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import type { QueryResult, QueryResultRow } from "pg";

import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";
import { COIN_METADATA_SQL } from "@blast/server/modules/social/portfolio/coin-metadata.ts";
import { readTradeCoins } from "@blast/server/modules/social/trades/coins.ts";
import { SALE_B, SUI } from "../../../../test/fixtures/modules/social/trades/fixtures.ts";
import { failureOf, filledOut, fullnodeTradeLookup, tradeBody, tradeLogEntry, type ExecutedTrade, type TradeRow } from "@blast/server/modules/social/trades/swap.ts";

/**
 * Social feed R3-31: the swap path's pure parts — what filled, the trade's
 * log row, who pays, and the signer boundary: the
 * server's trade code holds no key and signs nothing (AC-7).
 */

const SENDER = "0x0000000000000000000000000000000000000000000000000000000000000e3b";

const row: TradeRow = {
  trade_id: "00000000-0000-4000-8000-000000000001",
  account_id: "00000000-0000-4000-8000-0000000000a1",
  idempotency_key: "4a0b7c5e-8f3d-4b2a-9c1e-6d5f4e3a2b1c",
  quote_digest: Buffer.alloc(32),
  side: "buy",
  sender: SENDER,
  in_coin: SUI,
  out_coin: SALE_B,
  amount_in: "100000000",
  amount_out: "332001975262684891",
  min_out: "330341965386371466",
  slippage_bps: 50,
  route: [],
  route_label: "SUI → BEE · Cetus",
  usd_value: "0.12",
  fee_payer: "blast",
  reservation_id: "00000000-0000-4000-8000-0000000000aa",
  tx_bytes: Buffer.from([1, 2, 3]),
  digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi",
  expires_at_ms: "1791000110000",
  state: "built",
  failure_code: null,
  amount_out_filled: null,
  created_at_ms: "1791000000000",
  settled_at_ms: null,
};

test("what filled is the sender's gain in the coin; a SUI fill the wallet paid gas from adds the gas back", () => {
  const changes = [
    { coinType: SALE_B, address: SENDER, amount: "332001975262684800" },
    { coinType: SUI, address: SENDER, amount: "-100000000" },
    { coinType: SALE_B, address: "0x0000000000000000000000000000000000000000000000000000000000000bad", amount: "9" },
  ];
  assert.equal(filledOut({ success: true, sender: SENDER, balanceChanges: changes, gasMist: 0n, abort: null }, row), 332_001_975_262_684_800n);
  const sell = { ...row, in_coin: SALE_B, out_coin: SUI, fee_payer: "wallet" as const };
  const sold = [{ coinType: SUI, address: SENDER, amount: "3982156" }];
  assert.equal(filledOut({ success: true, sender: SENDER, balanceChanges: sold, gasMist: 1_500_000n, abort: null }, sell), 5_482_156n);
  assert.equal(filledOut({ success: true, sender: SENDER, balanceChanges: sold, gasMist: 1_500_000n, abort: null }, { ...sell, fee_payer: "blast" }), 3_982_156n);
});

test("a trade that failed on its minimum says the price moved, for Cetus and both versions of Aftermath's AMM", () => {
  const failed = (packageId: string, module: string, code: number) =>
    failureOf({ success: false, sender: SENDER, balanceChanges: [], gasMist: 0n, abort: { packageId, module, code } });
  const amm = "0xe52057ba34734150ec14b6be4c7710a2ddf46dae5a962333617cf5cba8f8b9cf";
  assert.equal(failed("0x3", "errors", 1), "price_moved");
  assert.equal(failed(amm, "swap", 48), "price_moved");
  assert.equal(failed("0xf948935b111990c2b604900c9b2eeb8f24dcf9868a45d1ea1653a5f282c10e29", "swap", 48), "price_moved");
  assert.equal(failed(amm, "swap", 47), "execution_failed");
  assert.equal(failed("0x3", "swap", 48), "execution_failed", "another package's code 48 is its own");
});

test("a wallet-paid SUI fill excludes storage rebates from its bought amount", async () => {
  const client = { core: { getTransaction: async () => ({
    Transaction: {
      transaction: { sender: SENDER },
      effects: { transactionDigest: row.digest, status: { success: true, error: null }, gasUsed: { computationCost: "50", storageCost: "50", storageRebate: "200" } },
      balanceChanges: [{ coinType: SUI, address: SENDER, amount: "1100" }],
      timestampMs: 1792400000000,
      checkpoint: "326274009",
    },
  }) } } as unknown as SuiGrpcClient;
  const executed = await fullnodeTradeLookup(() => client).executed(row.digest!);
  assert.ok(executed);
  assert.equal(executed.gasMist, -100n);
  assert.equal(executed.timestampMs, 1792400000000);
  assert.equal(executed.checkpoint, "326274009");
  assert.equal(filledOut(executed, { ...row, out_coin: SUI, fee_payer: "wallet" }), 1000n);
});

test("an answer about another transaction, or one with no checkpoint, settles nothing and is not taken for an unknown one", async () => {
  const answer = (transactionDigest: string, checkpoint: string | null) => ({ core: { getTransaction: async () => ({
    Transaction: {
      transaction: { sender: SENDER },
      effects: { transactionDigest, status: { success: true, error: null }, gasUsed: { computationCost: "1", storageCost: "1", storageRebate: "1" } },
      balanceChanges: [{ coinType: SALE_B, address: SENDER, amount: "1" }], timestampMs: 1792400000000, checkpoint,
    },
  }) } }) as unknown as SuiGrpcClient;
  const read = (client: SuiGrpcClient) => fullnodeTradeLookup(() => client).executed(row.digest!);
  await assert.rejects(read(answer("8f7kPL6Fz4hZxVV1r7dE3nZbQnVtqcWMYrRz5p5uC2Ah", "326274009")), /did not answer about this transaction/);
  await assert.rejects(read(answer(row.digest!, null)), /did not answer about this transaction/);
  assert.equal((await read(answer(row.digest!, "326274009")))?.success, true);
});

test("a trade that went through but comes without its balance changes settles nothing", async () => {
  // The SDK answers an empty list when the node left them out.
  for (const balanceChanges of [undefined, []]) {
    const client = { core: { getTransaction: async () => ({
      Transaction: {
        transaction: { sender: SENDER },
        effects: { transactionDigest: row.digest, status: { success: true, error: null }, gasUsed: { computationCost: "1", storageCost: "1", storageRebate: "1" } },
        balanceChanges, timestampMs: 1792400000000, checkpoint: "326274009",
      },
    }) } } as unknown as SuiGrpcClient;
    await assert.rejects(fullnodeTradeLookup(() => client).executed(row.digest!), /left out the balance changes/);
  }
});

test("the network fee is never taken for the payout of a sale", () => {
  const sale = { ...row, in_coin: SALE_B, out_coin: SUI, fee_payer: "wallet" as const };
  const filled = (balanceChanges: ExecutedTrade["balanceChanges"]) => filledOut({ success: true, sender: SENDER, balanceChanges, gasMist: 1_500_000n, abort: null }, sale);
  const sold = { coinType: SALE_B, address: SENDER, amount: "-100" };
  assert.equal(filled([]), 0n);
  assert.equal(filled([{ ...sold, address: `0x${"b".repeat(64)}` }]), 0n, "another wallet's changes say nothing");
  assert.equal(filled([sold]), 0n, "what was sold does not show what was paid");
  assert.equal(filled([sold, { coinType: SUI, address: SENDER, amount: "0" }]), 1_500_000n, "a payout of exactly the fee, shown as no change");
  assert.equal(filled([sold, { coinType: SUI, address: SENDER, amount: "-500000" }]), 1_000_000n);
});

const EPOCH = 1_332n;
const CHAIN = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const COIN = { objectId: `0x${"c".repeat(64)}`, version: "5", digest: CHAIN };

/** A trade's signed bytes: on Blast's gas they hold for this epoch and the next, on the wallet's own coin for ever. */
async function signedBytes(payer: "blast" | "wallet"): Promise<Readonly<{ digest: string; bytes: Uint8Array }>> {
  const tx = new Transaction();
  tx.setSender(SENDER);
  tx.setGasOwner(payer === "blast" ? `0x${"5".repeat(64)}` : SENDER);
  tx.setGasPrice(1_000);
  tx.setGasBudget(5_000_000);
  tx.setGasPayment(payer === "blast" ? [] : [COIN]);
  tx.setExpiration(payer === "wallet" ? { None: true } : { ValidDuring: { minEpoch: `${EPOCH}`, maxEpoch: `${EPOCH + 1n}`, minTimestamp: null, maxTimestamp: null, chain: CHAIN, nonce: 7 } });
  const bytes = await tx.build();
  return { bytes, digest: TransactionDataBuilder.getDigestFromBytes(bytes) };
}

type Knows = Readonly<{ epoch?: bigint; /** The oldest checkpoint it holds; the trade's first epoch starts at 200. */ from?: bigint; /** The second look finds the trade. */ found?: true; /** The chain of the node that says where the trade's time starts. */ epochChain?: string | null }>;

/** A node asked about a trade that the first look did not find. It answers about epochs and that trade, and nothing else. */
function nodeAsked(trade: string, { epoch = EPOCH, from = 100n, found, epochChain = CHAIN }: Knows, calls: string[] = []): SuiGrpcClient {
  return {
    ledgerService: {
      batchGetTransactions: ({ digests }: { digests: string[] }) => {
        calls.push("trade");
        assert.deepEqual(digests, [trade]);
        return {
          headers: Promise.resolve({ "x-sui-chain-id": CHAIN, "x-sui-epoch": `${epoch}`, "x-sui-lowest-available-checkpoint": `${from}` }),
          response: Promise.resolve({ transactions: [{ result: found ? { oneofKind: "transaction", transaction: { digest: trade } } : { oneofKind: "error", error: { code: 5 } } }] }),
        };
      },
      getEpoch: async (asked: { epoch: bigint }) => {
        calls.push("epoch");
        return { headers: epochChain === null ? {} : { "x-sui-chain-id": epochChain }, response: { epoch: { epoch: asked.epoch, firstCheckpoint: 200n } } };
      },
    },
  } as unknown as SuiGrpcClient;
}

const OTHER_CHAIN = "8f7kPL6Fz4hZxVV1r7dE3nZbQnVtqcWMYrRz5p5uC2Ah";
for (const [what, payer, knows, proven, reads] of [
  ["on Blast's gas, in its second and last epoch", "blast", { epoch: EPOCH + 1n }, false, ["trade"]],
  ["on Blast's gas, right after it", "blast", { epoch: EPOCH + 2n }, false, ["trade"]],
  ["on Blast's gas, a full epoch after it", "blast", { epoch: EPOCH + 3n }, true, ["trade", "epoch"]],
  ["on Blast's gas, but the second look finds it", "blast", { epoch: EPOCH + 3n, found: true }, false, ["trade"]],
  ["on Blast's gas, and the node dropped the start of its time", "blast", { epoch: EPOCH + 3n, from: 201n }, false, ["trade", "epoch"]],
  ["on Blast's gas, and another chain says when its time started", "blast", { epoch: EPOCH + 3n, epochChain: OTHER_CHAIN }, false, ["trade", "epoch"]],
  ["on Blast's gas, and no chain is named for when its time started", "blast", { epoch: EPOCH + 3n, epochChain: null }, false, ["trade", "epoch"]],
  ["on the wallet's coin, with no last epoch", "wallet", { epoch: EPOCH + 300n }, false, []],
] as const satisfies readonly (readonly [string, "blast" | "wallet", Knows, boolean, readonly string[]])[]) {
  test(`a trade Sui does not show, ${what}: ${proven ? "it never runs" : "it may still go through"}`, async () => {
    const trade = await signedBytes(payer);
    const calls: string[] = [];
    const client = nodeAsked(trade.digest, knows, calls);
    assert.equal(await fullnodeTradeLookup(() => client).neverRuns(trade, AbortSignal.timeout(1_000)), proven);
    assert.deepEqual(calls, reads);
  });
}

test("a trade's log row: trade_buy or trade_sell, what it gets as the coin and what it gives as the quote, keyed by the trade", () => {
  assert.deepEqual(tradeLogEntry(row), {
    accountId: row.account_id,
    kind: "trade_buy",
    idempotencyKey: `trade:${row.idempotency_key}`,
    txId: row.trade_id,
    coinType: SALE_B,
    amount: row.amount_out,
    quoteType: SUI,
    quoteAmount: row.amount_in,
    usdValue: "0.12",
  });
  assert.equal(tradeLogEntry({ ...row, side: "sell" }).kind, "trade_sell");
});

test("the bytes to sign are answered only while the trade is built", () => {
  assert.equal(tradeBody(row).transaction_bytes, "AQID");
  assert.deepEqual(tradeBody(row).network_fee, { payer: "blast", label: "Paid by Blast" });
  assert.equal(tradeBody({ ...row, state: "confirmed", amount_out_filled: "1", settled_at_ms: "1791000005000" }).transaction_bytes, null);
  assert.equal(tradeBody({ ...row, fee_payer: null, tx_bytes: null, digest: null, state: "failed", failure_code: "quote_expired" }).network_fee, null);
});

test("the server's trade code holds no key and signs nothing: it builds bytes for the wallet (R3-31-AC-7)", () => {
  const dir = new URL("./", import.meta.url);
  const sources = readdirSync(dir).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && name !== "fixtures.ts");
  assert.ok(sources.includes("swap.ts") && sources.includes("quote.ts"));
  for (const name of sources) {
    const source = readFileSync(new URL(name, dir), "utf8");
    for (const pattern of [/keypairs/i, /Keypair/, /fromSecretKey/, /signTransaction\(/, /signAndExecute/, /executeTransaction\(/, /PRIVATE_KEY|SECRET_KEY|MNEMONIC/]) {
      assert.doesNotMatch(source, pattern, `${name} must not ${pattern}`);
    }
  }
});

test("verified ecosystem coin types can be quoted before their decimals are indexed", async () => {
  const brook = coreCoin(listedType("BROOK"))!;
  const harbor = coreCoin(listedType("HARBOR"))!;
  const lookalike = `0x${"8".repeat(64)}::brook::BROOK`;
  const db = {
    async read<Row extends QueryResultRow>(sql: string): Promise<QueryResult<Row>> {
      const rows = sql === COIN_METADATA_SQL
        ? [{ coin_type: harbor.coinType, decimals: null, is_presale: false }]
        : [];
      return { rows: rows as unknown as Row[], rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
    },
  };
  const coins = await readTradeCoins(db, [brook.coinType, harbor.coinType, lookalike], Date.now());
  assert.deepEqual([...coins.values()].map(({ coinType, symbol, decimals, usdPrice }) => [coinType, symbol, decimals, usdPrice]), [
    [brook.coinType, "BROOK", 6, null],
    [harbor.coinType, "HARBOR", 9, null],
  ]);
});
