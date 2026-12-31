import assert from "node:assert/strict";
import test from "node:test";

import { TransactionError } from "@mysten/sui/client";
import { RpcError, type SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { MLDSA65Keypair } from "@mysten/sui/keypairs/mldsa65";

import { createPostQuantumPublisher } from "./post-quantum.ts";
import { FENCE_GAS_LIMIT, planFence, readLandedPlan, resolveSupersededPlan, storedFence, walletPlanFailed } from "./reconcile.ts";
import type { LaunchStepPlan, SupersededPlanRow } from "./store.ts";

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

/** The plan as a superseded row keeps it: its digest and the fence of its bytes, never the bytes. */
const fenced = (saved: LaunchStepPlan) => ({ digest: saved.digest, fence: planFence(saved.plan.steps[0]!.transaction) });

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
  assert.equal(await walletPlanFailed(node([[effect("5")]]), fenced(saved)), true);
  assert.equal(await walletPlanFailed(node([[effect("5", DIGEST, DIGEST)]]), fenced(saved)), false);
  assert.equal(await walletPlanFailed(node([[effect("6")]]), fenced(saved)), false);
  assert.equal(await walletPlanFailed(node([[effect("5", OTHER)]]), fenced(saved)), false);
});

test("recovery finds an earlier consumer after subsequent spends or merging the gas coin", async () => {
  const saved = await retained();
  assert.equal(await walletPlanFailed(node([[effect("7"), effect("6")], [effect("5")]]), fenced(saved)), true);
  assert.equal(await walletPlanFailed(node([[], [effect("5")]]), fenced(saved)), true, "scan-limited empty pages are followed");
  assert.equal(await walletPlanFailed(node([]), fenced(saved)), false, "no proof never authorizes another mint");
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
  assert.equal(await walletPlanFailed(node([]), fenced(saved)), false, "even an exhausted history can lag execution");
});

test("a missing live plan can resume with current gas or when history is pruned", async () => {
  const saved = await retained();
  assert.equal(await walletPlanFailed(node([], { currentGas: true }), fenced(saved)), false);
  assert.equal(await walletPlanFailed(node([], { rangeError: true }), fenced(saved)), false);
});

test("a pruned epoch still allows replacement evidence from retained history", async () => {
  const saved = await retained(true);
  assert.equal(await walletPlanFailed(node([[effect("5")]], { floor: 300n, missingEpoch: true }), fenced(saved)), true);
});

test("a closed window with untouched gas retires the plan, because those bytes can never run", async () => {
  const saved = await retained(true);
  const calls: string[] = [];
  assert.equal(await walletPlanFailed(node([], { currentGas: true, calls, epoch: 1335n }), fenced(saved)), true);
  assert.deepEqual(calls, ["epoch", "gas"], "the epoch is read first, so the gas check cannot race the window's last epoch");
  assert.equal(await walletPlanFailed(node([], { currentGas: true, epoch: 1333n }), fenced(saved)), false, "the last valid epoch can still execute");
  assert.equal(await walletPlanFailed(node([], { currentGas: true, epoch: 1334n }), fenced(saved)), false, "one epoch of margin, in case the gas read came from a lagging node");
  assert.equal(await walletPlanFailed(node([], { currentGas: true, epoch: undefined }), fenced(saved)), false, "no epoch, no proof");
  assert.equal(await walletPlanFailed(node([], { currentGas: true }), fenced(await retained())), false, "no window, no proof");
});


test("worker replacement requires the missing transaction and its retention window from the same endpoint", async () => {
  const saved = await addressBalancePlan();
  const executable = { digest: saved.digest, transaction: saved.plan.steps[0]!.transaction };
  const signer = MLDSA65Keypair.generate();
  const terms = { worker: signer.toSuiAddress(), fee_mist: "10000000" };
  const headers = { "x-sui-chain-id": validity.chain, "x-sui-epoch": "1335", "x-sui-lowest-available-checkpoint": "100" };
  const missing = { oneofKind: "error", error: { code: 5 } };
  function publisher(readHeaders: Record<string, string>, result: object = missing, epochChain = validity.chain) {
    const client = {
      ledgerService: {
        batchGetTransactions: ({ digests }: { digests: string[] }) => {
          assert.deepEqual(digests, [saved.digest]);
          return {
            headers: Promise.resolve(readHeaders),
            response: Promise.resolve({ transactions: [{ result }] }),
          };
        },
        getEpoch: async ({ epoch }: { epoch: bigint }) => ({ response: { epoch: { epoch, firstCheckpoint: 200n } }, headers: { "x-sui-chain-id": epochChain } }),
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
  assert.equal(await publisher(headers, missing, OTHER).expiredWithoutExecution(executable, signal), false, "another chain's epoch says nothing about this window");
});

test("a fence keeps what proves bytes dead, and nothing that could sign them", async () => {
  const wallet = await retained(true);
  const fence = planFence(wallet.plan.steps[0]!.transaction);
  assert.deepEqual(fence, { gas_owner: ID, gas: [{ objectId: ID, version: "5", digest: DIGEST }], min_epoch: "1332", max_epoch: "1333" });
  assert.deepEqual(storedFence(wallet.plan.steps[0]!.transaction), fence);
  assert.equal(Object.hasOwn(storedFence(wallet.plan.steps[0]!.transaction)!, "transaction"), false);
  assert.deepEqual(planFence((await retained()).plan.steps[0]!.transaction), { gas_owner: ID, gas: [{ objectId: ID, version: "5", digest: DIGEST }], min_epoch: null, max_epoch: null });

  // A sponsored plan's gas is the sponsor's, so the sponsor's history is what can prove it replaced.
  const sponsor = `0x${"b".repeat(64)}`;
  const cosigned = new Transaction();
  cosigned.setSender(ID);
  cosigned.setGasOwner(sponsor);
  cosigned.setGasPayment([{ objectId: ID, version: "9", digest: DIGEST }]);
  assert.equal(planFence(await cosigned.toJSON()).gas_owner, sponsor);

  // More pinned gas than a stored fence keeps proves nothing, so none is kept; unreadable bytes keep no fence.
  const many = new Transaction();
  many.setSender(ID);
  many.setGasPayment(Array.from({ length: FENCE_GAS_LIMIT + 1 }, (_, index) => ({ objectId: `0x${(index + 1).toString(16).padStart(64, "0")}`, version: "1", digest: DIGEST })));
  const json = await many.toJSON();
  assert.equal(planFence(json).gas?.length, FENCE_GAS_LIMIT + 1);
  assert.equal(storedFence(json)?.gas, null);
  assert.equal(storedFence("not a transaction"), null);
  assert.equal(await walletPlanFailed(node([[effect("5")]]), { digest: DIGEST, fence: storedFence(json)! }), false, "a fence without gas proves nothing");
});

test("a stored fence proves exactly what the bytes proved", async () => {
  // Through JSON and back, as the database returns it.
  const stored = async (withValidity: boolean) => {
    const saved = await retained(withValidity);
    return { digest: saved.digest, fence: JSON.parse(JSON.stringify(storedFence(saved.plan.steps[0]!.transaction))) };
  };
  assert.equal(await walletPlanFailed(node([[effect("5")]]), await stored(false)), true);
  assert.equal(await walletPlanFailed(node([[effect("5", DIGEST, DIGEST)]]), await stored(false)), false, "the digest itself is no replacement");
  assert.equal(await walletPlanFailed(node([], { currentGas: true, epoch: 1335n }), await stored(true)), true);
  assert.equal(await walletPlanFailed(node([], { currentGas: true, epoch: 1334n }), await stored(true)), false);
  assert.equal(await walletPlanFailed(node([], { currentGas: true }), await stored(false)), false);
});

function landedNode(answer: "notFound" | "failed" | "success", calls: string[] = []): SuiGrpcClient {
  return {
    core: {
      getTransaction: async ({ digest }: { digest: string }) => {
        calls.push("transaction");
        if (answer === "notFound") throw new TransactionError("notFound", digest);
        if (answer === "failed") return { $kind: "FailedTransaction", FailedTransaction: { digest } };
        return { $kind: "Transaction", Transaction: { digest, effects: { changedObjects: [] }, objectTypes: {} } };
      },
      getObjects: async () => {
        calls.push("gas");
        return { objects: [] };
      },
      listTransactions: async () => {
        calls.push("history");
        return { transactions: [effect("5")], hasNextPage: false, endCursor: null };
      },
    },
    ledgerService: { getServiceInfo: async () => ({ response: { epoch: 1334n, lowestAvailableCheckpoint: 100n } }) },
  } as unknown as SuiGrpcClient;
}

const supersededRow = (outcome: SupersededPlanRow["outcome"], step: SupersededPlanRow["step"] = "create_launch"): SupersededPlanRow => ({
  digest: DIGEST, draftId: "draft", accountId: "account", step, creator: ID, fee: "wallet", reason: "first_buy_changed",
  launchpadOriginalPackageId: ID, coreOriginalPackageId: ID, outcome, transaction: null,
  fence: { gas_owner: ID, gas: [{ objectId: ID, version: "5", digest: DIGEST }], min_epoch: null, max_epoch: null },
});

test("a landed creation names its launch and coin, and a landed publication its coin and the creator's ticket", async () => {
  const launchpad = `0x${"1".repeat(64)}`;
  const core = `0x${"2".repeat(64)}`;
  const coinPackage = `0x${"3".repeat(64)}`;
  const object = (tag: string) => `0x${tag.repeat(64)}`;
  const coin = `${coinPackage}::pip::PIP`;
  const executed = (changedObjects: object[], objectTypes: Record<string, string>) => ({ core: {
    getTransaction: async ({ digest }: { digest: string }) => ({ $kind: "Transaction", Transaction: {
      digest, effects: { status: { success: true }, changedObjects }, objectTypes,
    } }),
  } }) as unknown as SuiGrpcClient;
  const row = (step: SupersededPlanRow["step"]) => ({ ...supersededRow("open", step), launchpadOriginalPackageId: launchpad, coreOriginalPackageId: core });
  const signal = new AbortController().signal;

  const creation = executed(
    [{ idOperation: "Created", objectId: object("4"), outputOwner: { $kind: "Shared", Shared: { initialSharedVersion: "21" } } }],
    { [object("4")]: `${launchpad}::launch::Launch<${coin},0x2::sui::SUI>` },
  );
  assert.deepEqual(await readLandedPlan(creation, row("create_launch"), signal),
    { status: "landed", landed: { coin_type: coin, launch_id: object("4"), ticket_id: null } });

  const publication = (owner: string) => {
    const owned = (objectId: string, address: string) => ({ idOperation: "Created", objectId, outputState: "ObjectWrite", outputVersion: "9", outputDigest: DIGEST, outputOwner: { $kind: "AddressOwner", AddressOwner: address } });
    return executed([
      { idOperation: "Created", objectId: coinPackage, outputState: "PackageWrite", outputVersion: "1", outputDigest: DIGEST, outputOwner: { $kind: "Immutable", Immutable: true } },
      owned(object("5"), owner), owned(object("6"), owner), owned(object("7"), `0x${"c".padStart(64, "0")}`),
    ], {
      [coinPackage]: "package",
      [object("5")]: `${launchpad}::launch_ticket::LaunchTicket<${coin}>`,
      [object("6")]: `${core}::sealed_treasury_cap::SealedTreasuryCap<${coin}>`,
      [object("7")]: `0x2::coin_registry::Currency<${coin}>`,
    });
  };
  assert.deepEqual(await readLandedPlan(publication(ID), row("publish_coin"), signal),
    { status: "landed", landed: { coin_type: coin, launch_id: null, ticket_id: object("5") } });
  assert.deepEqual(await readLandedPlan(publication(object("b")), row("publish_coin"), signal),
    { status: "landed", landed: { coin_type: coin, launch_id: null, ticket_id: null } }, "a worker still holds the ticket");
});

test("a superseded digest reads as the chain has it, and only an open one tries its fence", async () => {
  const signal = new AbortController().signal;
  assert.deepEqual(await readLandedPlan(landedNode("notFound"), supersededRow("open"), signal), { status: "not_found" });
  assert.deepEqual(await readLandedPlan(landedNode("failed"), supersededRow("open"), signal), { status: "failed" });
  // Executed, though its effects name nothing this step creates: still landed.
  assert.deepEqual(await readLandedPlan(landedNode("success"), supersededRow("open"), signal),
    { status: "landed", landed: { coin_type: null, launch_id: null, ticket_id: null } });
  assert.deepEqual(await readLandedPlan(landedNode("success"), supersededRow("open", "payment"), signal),
    { status: "landed", landed: { coin_type: null, launch_id: null, ticket_id: null } });

  const calls: string[] = [];
  assert.deepEqual(await resolveSupersededPlan(landedNode("notFound", calls), supersededRow("open"), signal), { status: "dead" });
  assert.deepEqual(calls, ["transaction", "gas", "history"]);
  const recheck: string[] = [];
  assert.deepEqual(await resolveSupersededPlan(landedNode("notFound", recheck), supersededRow("void"), signal), { status: "not_found" });
  assert.deepEqual(recheck, ["transaction"], "a void row's re-check only asks whether it landed");
  assert.deepEqual(await resolveSupersededPlan(landedNode("notFound"), { ...supersededRow("open"), fence: null }, signal), { status: "not_found" });
});
