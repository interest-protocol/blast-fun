import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ContractViolation } from "./decimal.ts";
import { coinDistributionsPath, parseCoinDistributions, readCoinDistributions } from "./distributions.ts";

const wallet = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const coin = `${wallet(99)}::coin::COIN`;
const snapshot = { checkpoint: 100, timestamp_ms: 10_000 };
const deployment = "a".repeat(64);
const provenance = {
  ...snapshot, network: "mainnet", deployment_fingerprint: deployment, observed_ms: 10_010, lag_ms: 10,
};

function evidence(n = 5) {
  const positions = Array.from({ length: n }, (_, i) => ({ address: wallet(i + 10), balance: String(i), service: null }));
  const transfers = (slot: number) => [{
    checkpoint: 99, tx_slot: slot + 1, timestamp_ms: 9_900,
    digest: slot === 0 ? null : "8Lq3nTw9vXc2JbZp5RkHf7Ym4Ds1Ga6Ue2Wq9Nt3Hx5P",
    zero_address_amount: "7", recipients: positions.map(({ address }) => ({ address, amount: "20000000000000" })),
  }];
  return {
    ...snapshot, coin, provenance: { ...provenance }, original_supply: "18446744073709551615", live_supply: "18446744073709551615",
    coverage: { status: "bounded", reason: null, holders_checked: 5, changes_per_holder: 64, first_checkpoint: 50, last_checkpoint: 99 },
    sources: [
      { address: wallet(1), balance: "0", transfers: transfers(0) },
      { address: wallet(2), balance: "100", transfers: transfers(1) },
    ],
    positions,
  };
}

test("the documented blast-infra distribution snapshot parses without lossy conversions", () => {
  const example = JSON.parse(readFileSync(new URL("../../../test/fixtures/modules/launchpad-contract/fixtures/distributions.fixture.json", import.meta.url), "utf8")) as { coin: string };
  const read = parseCoinDistributions(example.coin, example);
  assert.equal(read.sources[0]!.transfers[0]!.recipients[0]!.amount, 2_000_000_000_000n);
  assert.equal(read.positions.length, 6);
  assert.deepEqual(read.positions[5]!.service, { kind: "router", name: "Aggregator partner fee" });
  assert.equal(read.coverage.status, "bounded");
});

test("two verified sends to the same wallets keep distinct credits and one current balance per wallet", () => {
  const result = parseCoinDistributions(coin, evidence());
  assert.equal(result.originalSupply, 18_446_744_073_709_551_615n);
  assert.equal(result.liveSupply, 18_446_744_073_709_551_615n);
  assert.equal(result.sources[0]!.balance, 0n, "a distributor can have left the top holders");
  const send = result.sources[0]!.transfers[0]!;
  assert.equal(send.zeroAddressAmount, 7n);
  assert.equal(send.digest, null);
  assert.equal(send.timestampMs, 9_900);
  assert.equal(send.txSlot, 1);
  assert.equal(send.recipients[0]!.amount, 20_000_000_000_000n);
  assert.equal(result.sources[1]!.transfers[0]!.txSlot, 2);
  assert.equal(result.positions.length, 5);
  assert.deepEqual(result.positions[0], { address: wallet(10), balance: 0n, service: null });
  assert.equal(result.coverage.changesPerHolder, 64);
});

test("a service can be the only payee with a remaining balance, without counting toward the threshold", () => {
  const body = evidence(6);
  const service = { kind: "router", name: "Aggregator partner fee" };
  const positions = body.positions.map((row, i) => ({ ...row, balance: i ? "0" : "10", service: i ? null : service }));
  const read = parseCoinDistributions(coin, { ...body, positions });
  assert.deepEqual(read.positions[0]!.service, service);
  assert.equal(read.positions.filter(row => !row.service).reduce((sum, row) => sum + row.balance, 0n), 0n);
  const missing = positions.map(({ address, balance }) => ({ address, balance }));
  assert.throws(() => parseCoinDistributions(coin, { ...body, positions: missing }), ContractViolation);
  service.kind = "future_service";
  assert.equal(parseCoinDistributions(coin, { ...body, positions }).positions[0]!.service?.kind, "service");
  body.sources[0]!.transfers[0]!.recipients[0]!.amount = "20000000000001";
  assert.throws(() => parseCoinDistributions(coin, { ...body, positions }), ContractViolation);
  assert.throws(() => parseCoinDistributions(coin, { ...evidence(), positions: positions.slice(0, 5) }), ContractViolation);
});

test("incomplete coverage stays explicit, including a zero supply or no usable history", () => {
  const body = evidence();
  const partial = { ...body, coverage: { ...body.coverage, status: "partial", reason: "result_limit" } };
  assert.equal(parseCoinDistributions(coin, partial).coverage.reason, "result_limit");
  const empty = { ...body, original_supply: "0", live_supply: "0", sources: [], positions: [] };
  assert.equal(parseCoinDistributions(coin, empty).liveSupply, 0n);
  const coverage = { ...body.coverage, status: "unavailable", first_checkpoint: null, last_checkpoint: null, reason: "history_unavailable", holders_checked: 0, changes_per_holder: 0 };
  assert.equal(parseCoinDistributions(coin, { ...empty, live_supply: null, coverage }).liveSupply, null);
  assert.throws(() => parseCoinDistributions(coin, { ...body, coverage, live_supply: null }), ContractViolation);
  assert.throws(() => parseCoinDistributions(coin, { ...empty, coverage }), ContractViolation);
});

test("a broken proof, balance or checkpoint is never treated as evidence", () => {
  const reject = (edit: (body: ReturnType<typeof evidence>) => void) => {
    const body = evidence();
    edit(body);
    assert.throws(() => parseCoinDistributions(coin, body), ContractViolation);
  };
  reject(body => { body.coin = `${wallet(4)}::coin::OTHER`; });
  reject(body => { body.provenance.checkpoint++; });
  reject(body => { body.coverage.first_checkpoint = 100; });
  reject(body => { body.sources[0]!.transfers[0]!.checkpoint = 101; });
  reject(body => { body.sources[0]!.transfers[0]!.timestamp_ms = 10_001; });
  reject(body => { body.sources[0]!.transfers[0]!.tx_slot = 2; });
  reject(body => { body.sources[0]!.transfers[0]!.tx_slot = 0; });
  reject(body => { body.sources[0]!.transfers[0]!.recipients[0]!.amount = "18446744073709"; });
  reject(body => { body.sources[0]!.transfers[0]!.digest = "0".repeat(44); });
  reject(body => { body.sources[0]!.transfers[0]!.recipients.pop(); });
  reject(body => { body.sources[0]!.transfers[0]!.recipients[0]!.amount = "0"; });
  reject(body => { body.sources[0]!.transfers[0]!.recipients[0]!.address = wallet(11); });
  reject(body => { body.sources[0]!.address = wallet(10); });
  reject(body => { body.sources[0]!.address = wallet(2); });
  reject(body => { body.sources[0]!.address = wallet(0); });
  reject(body => { body.original_supply = "18446744073709551616"; });
  reject(body => { body.positions[0]!.balance = "-1"; });
  reject(body => { body.positions.pop(); });
  reject(body => { body.positions.push(body.positions[0]!); });
  reject(body => { body.positions.push({ address: wallet(8), balance: "1", service: null }); });
});

test("caps apply to all source transactions and recipient credits combined", () => {
  assert.equal(parseCoinDistributions(coin, evidence(256)).positions.length, 256);
  assert.throws(() => parseCoinDistributions(coin, evidence(257)), ContractViolation);
  const many = evidence();
  const send = many.sources[0]!.transfers[0]!;
  many.sources[0]!.transfers = Array.from({ length: 31 }, (_, i) => ({ ...send, tx_slot: 33 - i }));
  assert.equal(parseCoinDistributions(coin, many).sources[0]!.transfers.length, 31);
  many.sources[0]!.transfers.push(send);
  assert.throws(() => parseCoinDistributions(coin, many), ContractViolation);
});

test("validated market reads reject mismatched snapshots without falling back to ownership links", async () => {
  const body = evidence();
  const requested: string[] = [];
  const deps = {
    origin: "https://infra.invalid", expected: { network: "mainnet", deployment } as const,
    now: () => 10_010, timeoutMs: 1_000, statusCacheMs: 0,
    fetch: (async (input: RequestInfo | URL) => {
      requested.push(String(input));
      return Response.json(body);
    }) as typeof fetch,
  };
  assert.throws(() => coinDistributionsPath(`${coin}/links`));
  assert.equal((await readCoinDistributions(coin, deps)).status, "fresh");
  body.timestamp_ms++;
  const refused = await readCoinDistributions(coin, deps);
  assert.equal(refused.status, "unavailable");
  assert.equal(refused.provenance.reason, "contract-violation");
  assert.deepEqual(requested, Array(2).fill(`https://infra.invalid/v1/coins/${coin}/distributions`));
});
