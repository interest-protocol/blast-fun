import assert from "node:assert/strict";
import test from "node:test";

import { RpcError, type SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { MLDSA65Keypair } from "@mysten/sui/keypairs/mldsa65";

import { createPostQuantumPublisher } from "./post-quantum.ts";
import { walletPlanFailed } from "./reconcile.ts";
import type { LaunchStepPlan } from "./store.ts";

const ID = `0x${"a".repeat(64)}`;
const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const OTHER = "11111111111111111111111111111111";

const validity = { minEpoch: "1332", maxEpoch: "1333", minTimestamp: null, maxTimestamp: null, chain: DIGEST, nonce: 7 };

async function retained(withValidity = false): Promise<LaunchStepPlan> {
  const transaction = new Transaction();
  transaction.setSender(ID);
  transaction.setGasPayment([{ objectId: ID, version: "5", digest: DIGEST }]);
  if (withValidity) transaction.setExpiration({ ValidDuring: validity });
  return { digest: DIGEST, plan: { draft_id: "draft", version: 1, launchpad_original_package_id: ID, steps: [{ kind: "publish_coin", transaction: await transaction.toJSON() }] } };
}

function effect(version: string, inputDigest = DIGEST, transactionDigest = OTHER) {
  return { $kind: "Transaction", Transaction: { digest: transactionDigest, effects: { changedObjects: [{ objectId: ID, inputState: "Exists", inputVersion: version, inputDigest }] } } };
}

type NodeOptions = { floor?: bigint; rangeError?: boolean; currentGas?: boolean; missingEpoch?: boolean; epoch?: bigint | undefined; calls?: string[] };

function node(pages: ReturnType<typeof effect>[][], options: NodeOptions = {}): SuiGrpcClient {
  const { floor = 100n, rangeError = false, currentGas = false, missingEpoch = false, calls = [] } = options;
  // An explicit `epoch: undefined` is a node that reports no epoch; only an omitted option takes the default.
  const epoch = "epoch" in options ? options.epoch : 1334n;
  return { ledgerService: {
    getServiceInfo: async () => {
      calls.push("epoch");
      return { response: { epoch, lowestAvailableCheckpoint: floor } };
    },
    getEpoch: async ({ epoch }: { epoch: bigint }) => {
      if (missingEpoch) throw new RpcError("epoch outside retention", "NOT_FOUND");
      return { response: { epoch: { epoch, firstCheckpoint: (epoch - 1330n) * 100n } } };
    },
  }, core: {
    getObjects: async () => {
      calls.push("gas");
      return { objects: currentGas ? [{ objectId: ID, version: "5", digest: DIGEST }] : [] };
    },
    listTransactions: async ({ filter, before, startCheckpoint }: { filter: { sender: string }; before: string | null; startCheckpoint?: bigint }) => {
      assert.equal(currentGas, false, "still-current gas never needs history");
      assert.equal(filter.sender, ID);
      if (missingEpoch) assert.equal(startCheckpoint, floor);
      if (rangeError || startCheckpoint === undefined || startCheckpoint < floor) throw new RpcError("requested data below earliest available", "OUT_OF_RANGE");
      const index = before === null ? 0 : Number(before);
      return { transactions: pages[index] ?? [], hasNextPage: index + 1 < pages.length, endCursor: String(index + 1) };
    },
  } } as unknown as SuiGrpcClient;
}

test("only another finalized transaction consuming the exact pinned reference permits replacement", async () => {
  const saved = await retained();
  assert.equal(await walletPlanFailed(node([[effect("5")]]), saved), true);
  assert.equal(await walletPlanFailed(node([[effect("5", DIGEST, DIGEST)]]), saved), false);
  assert.equal(await walletPlanFailed(node([[effect("6")]]), saved), false);
  assert.equal(await walletPlanFailed(node([[effect("5", OTHER)]]), saved), false);
});

test("recovery finds an earlier consumer after subsequent spends or merging the gas coin", async () => {
  const saved = await retained();
  assert.equal(await walletPlanFailed(node([[effect("7"), effect("6")], [effect("5")]]), saved), true);
  assert.equal(await walletPlanFailed(node([[], [effect("5")]]), saved), true, "scan-limited empty pages are followed");
  assert.equal(await walletPlanFailed(node([]), saved), false, "no proof never authorizes another mint");
});

/**
 * A creator-paid plan whose gas the node took from the sender's address
 * balance: no pinned coin to prove spent, and a validity window instead.
 */
async function addressBalancePlan(): Promise<LaunchStepPlan> {
  const transaction = new Transaction();
  transaction.setSender(ID);
  transaction.setGasPrice(1_000);
  transaction.setGasBudget(1_099_526_800n);
  transaction.setGasPayment([]);
  transaction.setExpiration({ ValidDuring: validity });
  return { digest: DIGEST, plan: { draft_id: "draft", version: 1, launchpad_original_package_id: ID, steps: [{ kind: "publish_coin", transaction: await transaction.toJSON() }] } };
}

test("an expired address-balance plan is retained without positive proof of non-execution", async () => {
  const saved = await addressBalancePlan();
  assert.equal(await walletPlanFailed(node([]), saved), false, "even an exhausted history can lag execution");
});

test("a missing live plan can resume with current gas or when history is pruned", async () => {
  const saved = await retained();
  assert.equal(await walletPlanFailed(node([], { currentGas: true }), saved), false);
  assert.equal(await walletPlanFailed(node([], { rangeError: true }), saved), false);
});

test("a pruned epoch still allows replacement evidence from retained history", async () => {
  const saved = await retained(true);
  assert.equal(await walletPlanFailed(node([[effect("5")]], { floor: 300n, missingEpoch: true }), saved), true);
});

test("a closed window with untouched gas retires the plan, because those bytes can never run", async () => {
  const saved = await retained(true);
  const calls: string[] = [];
  assert.equal(await walletPlanFailed(node([], { currentGas: true, calls, epoch: 1335n }), saved), true);
  assert.deepEqual(calls, ["epoch", "gas"], "the epoch is read first, so the gas check cannot race the window's last epoch");
  assert.equal(await walletPlanFailed(node([], { currentGas: true, epoch: 1333n }), saved), false, "the last valid epoch can still execute");
  assert.equal(await walletPlanFailed(node([], { currentGas: true, epoch: 1334n }), saved), false, "one epoch of margin, in case the gas read came from a lagging node");
  assert.equal(await walletPlanFailed(node([], { currentGas: true, epoch: undefined }), saved), false, "no epoch, no proof");
  assert.equal(await walletPlanFailed(node([], { currentGas: true }), await retained()), false, "no window, no proof");
});


test("worker replacement requires the missing transaction and its retention window from the same endpoint", async () => {
  const saved = await addressBalancePlan();
  const executable = { digest: saved.digest, transaction: saved.plan.steps[0]!.transaction };
  const signer = MLDSA65Keypair.generate();
  const terms = { worker: signer.toSuiAddress(), fee_mist: "10000000" };
  const headers = { "x-sui-chain-id": validity.chain, "x-sui-epoch": "1335", "x-sui-lowest-available-checkpoint": "100" };
  const missing = { oneofKind: "error", error: { code: 5 } };
  function publisher(readHeaders: Record<string, string>, result: object = missing) {
    const client = {
      ledgerService: {
        batchGetTransactions: ({ digests }: { digests: string[] }) => {
          assert.deepEqual(digests, [saved.digest]);
          return {
            headers: Promise.resolve(readHeaders),
            response: Promise.resolve({ transactions: [{ result }] }),
          };
        },
        getEpoch: async ({ epoch }: { epoch: bigint }) => ({ response: { epoch: { epoch, firstCheckpoint: 200n } } }),
      },
    } as unknown as SuiGrpcClient;
    return createPostQuantumPublisher(client, signer, terms);
  }

  const signal = new AbortController().signal;
  assert.equal(await publisher(headers).expiredWithoutExecution(executable, signal), true);
  assert.equal(await publisher({ ...headers, "x-sui-lowest-available-checkpoint": "201" }).expiredWithoutExecution(executable, signal), false);
  assert.equal(await publisher({ ...headers, "x-sui-epoch": "1333" }).expiredWithoutExecution(executable, signal), false);
  assert.equal(await publisher({ ...headers, "x-sui-chain-id": OTHER }).expiredWithoutExecution(executable, signal), false);
  assert.equal(await publisher(headers, { oneofKind: "transaction" }).expiredWithoutExecution(executable, signal), false);
});
