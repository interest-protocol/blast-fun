import assert from "node:assert/strict";
import test from "node:test";

import { Transaction } from "@mysten/sui/transactions";
import { fromBase64 } from "@mysten/sui/utils";

import { AirdropHeld, AirdropStopped, newRun, runAirdrop, runDone, runList, type AirdropDeps, type AirdropRun, type ChainStatus } from "./airdrop-run.ts";
import { shortfallText } from "./airdrop-text.ts";

const SENDER = `0x${"5".repeat(64)}`;
const PIP = `0x${"7".repeat(64)}::pip::PIP`;
const wallets = (count: number) => Array.from({ length: count }, (_, i) => ({ address: `0x${(i + 1).toString(16).padStart(64, "0")}`, atoms: 10n }));

type Fake = Readonly<{
  deps: AirdropDeps;
  signed: number[];
  sent: string[];
  saved: AirdropRun[];
  built: Transaction[];
  claims: (number | null)[];
}>;

/** A chain where every batch resolves from address balances, so each later batch can run in parallel. */
function fake(options: Partial<{ execute: (digest: string, call: number) => ChainStatus; status: (digest: string) => ChainStatus; sign: (call: number) => Promise<string>; epoch: bigint; claim: (batch: number | null, sent: number) => string | null | void }> = {}): Fake {
  const signed: number[] = [];
  const sent: string[] = [];
  const saved: AirdropRun[] = [];
  const built: Transaction[] = [];
  let nonce = 0;
  const claims: (number | null)[] = [];
  const deps: AirdropDeps = {
    async claim(send) {
      claims.push(send && send.batch);
      return options.claim?.(send && send.batch, sent.length) ?? null;
    },
    async build(tx) {
      built.push(tx);
      tx.setGasPrice(1_000);
      tx.setGasBudget(2_000_000);
      tx.setGasPayment([]);
      const epoch = options.epoch ?? 900n;
      tx.setExpiration({ ValidDuring: { minEpoch: String(epoch), maxEpoch: String(epoch + 1n), minTimestamp: null, maxTimestamp: null, chain: "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S", nonce: nonce++ } });
      return tx.build({ assumeSufficientAddressBalances: true });
    },
    epoch: async () => options.epoch ?? 900n,
    addressBalances: async () => ({ coin: 0n, sui: 0n }),
    async sign(bytes) {
      signed.push(bytes.length);
      return options.sign ? options.sign(signed.length) : "signature";
    },
    async execute(bytes) {
      const digest = await Transaction.from(bytes).getDigest();
      sent.push(digest);
      return options.execute?.(digest, sent.length) ?? "success";
    },
    status: async (digest) => options.status?.(digest) ?? "missing",
    save: (run) => { saved.push(run); return true; },
    update: () => undefined,
    concurrency: 2,
    measuredBudget: 1_000_000n,
    settleWaits: [0, 0],
  };
  return { deps, signed, sent, saved, built, claims };
}

const START = () => newRun({ sender: SENDER, coinType: PIP, symbol: "PIP", unit: "PIP", decimals: 0, recipients: wallets(5), batchSize: 2 });

test("the first batch sets aside what the rest need, then the rest run and every batch is recorded sent", async () => {
  const chain = fake();
  const run = await runAirdrop(START(), chain.deps);
  assert.equal(runDone(run), true);
  assert.equal(chain.signed.length, 3);
  assert.equal(chain.sent.length, 3);
  // The first transaction alone withdraws SUI too: the gas set aside for the two later batches.
  const withdrawn = (tx: Transaction) => tx.getData().inputs.filter((input) => input.$kind === "FundsWithdrawal").length;
  assert.equal(withdrawn(chain.built[0]!), 2);
  assert.equal(withdrawn(chain.built[1]!), 1);
  assert.ok(run.batches.every((record) => record.outcome === "success" && record.digest && !record.bytes), "settled records drop their signed bytes");
});

test("the signed bytes are saved before they are sent, so a reload can send the same transaction", async () => {
  const chain = fake();
  await runAirdrop(START(), chain.deps);
  const firstSave = chain.saved[0]!.batches[0]!;
  assert.ok(firstSave.bytes && firstSave.signature && firstSave.digest && firstSave.lastEpoch === "901");
  assert.equal(firstSave.outcome, undefined);
});

test("a first batch with no answer stops the run before any other batch is built", async () => {
  const chain = fake({ execute: () => "unknown", status: () => "missing" });
  const run = await runAirdrop(START(), chain.deps);
  assert.equal(chain.signed.length, 1);
  assert.equal(run.batches[0]!.outcome, undefined);
  assert.ok(run.batches[0]!.bytes, "kept for a resend");
});

test("resuming sends a kept, still valid transaction again without asking the wallet", async () => {
  const stalled = await runAirdrop(START(), fake({ execute: () => "unknown", status: () => "missing" }).deps);
  const chain = fake();
  const run = await runAirdrop(stalled, chain.deps);
  assert.equal(runDone(run), true);
  assert.equal(chain.signed.length, 2, "only the two later batches are signed");
  assert.equal(chain.sent[0], stalled.batches[0]!.digest, "the first send is the same transaction");
  assert.deepEqual(fromBase64(stalled.batches[0]!.bytes!).length > 0, true);
});

test("a kept transaction past its last epoch is built and signed again", async () => {
  const stalled = await runAirdrop(START(), fake({ execute: () => "unknown", status: () => "missing" }).deps);
  const chain = fake({ epoch: 902n });
  const run = await runAirdrop(stalled, chain.deps);
  assert.equal(runDone(run), true);
  assert.equal(chain.signed.length, 3);
  assert.notEqual(chain.sent[0], stalled.batches[0]!.digest);
});

test("a kept transaction that landed while the page was away is recorded, not sent again", async () => {
  const stalled = await runAirdrop(START(), fake({ execute: () => "unknown", status: () => "missing" }).deps);
  const digest = stalled.batches[0]!.digest!;
  const chain = fake({ status: (asked) => (asked === digest ? "success" : "missing") });
  const run = await runAirdrop(stalled, chain.deps);
  assert.equal(runDone(run), true);
  assert.ok(!chain.sent.includes(digest));
});

test("declining in the wallet stops the run: no further approval is asked for", async () => {
  const chain = fake({ sign: async (call) => { if (call === 2) throw new AirdropStopped("declined"); return "signature"; } });
  await assert.rejects(runAirdrop(START(), { ...chain.deps, concurrency: 1 }), AirdropStopped);
  assert.equal(chain.signed.length, 2);
  const last = chain.saved.at(-1)!;
  assert.equal(last.batches[0]!.outcome, "success");
  assert.equal(last.batches[2]!.digest, undefined);
});

test("a batch that failed on chain is recorded failed and the others still go", async () => {
  const chain = fake({ execute: (_digest, call) => (call === 2 ? "failure" : "success") });
  const run = await runAirdrop(START(), { ...chain.deps, concurrency: 1 });
  assert.deepEqual(run.batches.map((record) => record.outcome), ["success", "failure", "success"]);
});

test("a record the browser refuses to keep stops the run before its transaction is sent", async () => {
  const chain = fake();
  let saves = 0;
  // The browser refuses every write, starting with the first signed record.
  const deps = { ...chain.deps, save: (run: AirdropRun) => { saves += 1; chain.saved.push(run); return saves < 1; } };
  await assert.rejects(runAirdrop(START(), deps), (error: unknown) => error instanceof AirdropStopped && /couldn't save/.test(error.message));
  assert.equal(chain.sent.length, 0, "nothing goes out that a reload could not find");
});

test("an expired transaction is rebuilt only when two reads, after the epoch, both find nothing", async () => {
  const stalled = await runAirdrop(START(), fake({ execute: () => "unknown", status: () => "missing" }).deps);
  const digest = stalled.batches[0]!.digest!;
  let reads = 0;
  // A lagging node: missing once, then the transaction shows up.
  const chain = fake({ epoch: 902n, status: (asked) => (asked === digest && ++reads === 2 ? "success" : "missing") });
  const run = await runAirdrop(stalled, chain.deps);
  assert.equal(run.batches[0]!.outcome, "success");
  assert.ok(!chain.sent.includes(digest), "recorded from the node, not sent again");
  assert.equal(chain.signed.length, 2, "batch 1 was recorded, not signed again");
});

test("a kept airdrop shows the wallets and exact amounts Resume pays", () => {
  const recipients = [{ address: SENDER, atoms: 1_500_000_001n }, { address: PIP.slice(0, 66), atoms: 20n }];
  const { rows, parsed } = runList(newRun({ sender: SENDER, coinType: PIP, symbol: "PIP", unit: "PIP", decimals: 9, recipients, batchSize: 500 }));
  assert.deepEqual(rows.map(({ address, amount }) => [address, amount]), [[SENDER, "1.500000001"], [PIP.slice(0, 66), "0.00000002"]]);
  assert.deepEqual(parsed.recipients, recipients);
});

test("a short balance is said with its figures, and without any while amounts are hidden", () => {
  assert.equal(shortfallText(40n, 50n, 0, "PIP", false), "You have 40\u00a0PIP, 10 short");
  assert.equal(shortfallText(40n, 50n, 0, "PIP", true), "Not enough PIP in your wallet");
  assert.equal(shortfallText(50n, 50n, 0, "PIP", true), null);
});

test("every batch asks the server right before it goes out, and none is signed when it says no", async () => {
  const chain = fake();
  await runAirdrop(START(), { ...chain.deps, concurrency: 1 });
  assert.deepEqual(chain.claims, [null, 0, 1, 2]);
  const held = fake({ claim: () => { throw new AirdropHeld("held", true); } });
  await assert.rejects(runAirdrop(START(), held.deps), AirdropHeld);
  assert.deepEqual([held.signed, held.sent, held.saved], [[], [], []]);
});

test("a signed batch the server refuses is let go, and one it gave no answer on goes out later as it is", async () => {
  const stop = async (refused: boolean) => {
    const chain = fake({ claim: (batch) => { if (batch === 0) throw new AirdropHeld("held", refused); } });
    await assert.rejects(runAirdrop(START(), chain.deps), AirdropHeld);
    assert.equal(chain.sent.length, 0);
    return chain.saved.at(-1)!;
  };
  assert.deepEqual((await stop(true)).batches[0], {});
  const unanswered = await stop(false);
  const chain = fake();
  assert.equal(runDone(await runAirdrop(unanswered, chain.deps)), true);
  assert.equal(chain.sent[0], unanswered.batches[0]!.digest);
});

test("a yes that went stale while the laptop slept is asked for again before anything goes out", async (t) => {
  let now = 1_790_000_000_000;
  t.mock.method(Date, "now", () => now);
  const asleep = fake({ claim: (batch, sent) => { if (batch === 0 && sent === 0 && asleep.claims.length === 2) now += 11 * 60_000; } });
  await runAirdrop(START(), { ...asleep.deps, concurrency: 1 });
  assert.deepEqual(asleep.claims, [null, 0, 0, 1, 2]);
});

test("a batch the server knows as paid is recorded as paid and not sent again", async () => {
  const paid = fake({ claim: (batch) => (batch === 0 ? "earlier" : null) });
  const run = await runAirdrop(START(), paid.deps);
  assert.equal(runDone(run), true);
  assert.equal(run.batches[0]!.digest, "earlier");
  assert.equal(paid.sent.length, run.batches.length - 1);
});
