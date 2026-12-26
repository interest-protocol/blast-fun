import assert from "node:assert/strict";
import { test } from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import {
  OWNER_ACTION_POLICY,
  aliasSetId,
  checkOwnerAction,
  fragmentBytes,
  readChain,
  readiness,
  suiText,
  typeName,
  type CheckedAction,
} from "./owner-action.ts";

const pkg = OWNER_ACTION_POLICY.package;
const ai = normalizeSuiAddress("0x" + "1".repeat(64));
const main = normalizeSuiAddress("0x" + "2".repeat(64));
const vault = normalizeSuiAddress("0x" + "4".repeat(64));

type Build = Readonly<{
  call?: "withdraw" | "revoke_strategy" | "set_strategy";
  types?: readonly string[];
  amount?: bigint;
  gasOwner?: string;
  budget?: bigint;
  price?: bigint;
  chain?: string;
  maxEpoch?: number;
  extra?: boolean;
  target?: string;
}>;

async function build(options: Build = {}) {
  const tx = new Transaction();
  tx.setSender(ai);
  tx.setGasOwner(options.gasOwner ?? ai);
  tx.setGasPrice(options.price ?? 750n);
  tx.setGasBudget(options.budget ?? 4_000_000n);
  tx.setGasPayment([]);
  tx.setExpiration({
    ValidDuring: {
      minEpoch: "900",
      maxEpoch: String(options.maxEpoch ?? 901),
      minTimestamp: null,
      maxTimestamp: null,
      chain: options.chain ?? OWNER_ACTION_POLICY.chain,
      nonce: 7,
    },
  });
  const shared = tx.sharedObjectRef({ objectId: vault, initialSharedVersion: "12", mutable: true });
  const call = options.call ?? "withdraw";
  const target = options.target ?? pkg;
  if (call === "withdraw") {
    tx.moveCall({ target: `${target}::vault::withdraw`, arguments: [shared, tx.pure.u64(options.amount ?? 1_500_000_000n)] });
  } else {
    tx.moveCall({ target: `${target}::vault::${call}`, typeArguments: [...(options.types ?? ["0x5::blast::Blast", "0x2::sui::SUI"])], arguments: [shared] });
  }
  if (options.extra) tx.transferObjects([tx.gas], main);
  return tx.build();
}

test("reads the bytes from the fragment, URL-encoded or not", async () => {
  const bytes = await build();
  const encoded = encodeURIComponent(toBase64(bytes));
  assert.deepEqual(fragmentBytes(`#tx=${encoded}`), bytes);
  assert.deepEqual(fragmentBytes(`#tx=${toBase64(bytes)}`), bytes);
  assert.equal(fragmentBytes("#nope=1"), null);
  assert.equal(fragmentBytes(""), null);
});

test("accepts exactly a vault withdraw or revoke of the pinned package", async () => {
  const withdraw = checkOwnerAction(await build());
  assert.deepEqual(withdraw?.action, { kind: "withdraw", vault, amount: 1_500_000_000n });
  assert.equal(withdraw?.sender, ai);
  assert.equal(withdraw?.minEpoch, 900n);
  const revoke = checkOwnerAction(await build({ call: "revoke_strategy" }));
  assert.equal(revoke?.action.kind, "revoke");
  assert.match(revoke?.action.kind === "revoke" ? revoke.action.venueType : "", /::blast::Blast$/);
});

test("refuses anything else", async () => {
  const other = normalizeSuiAddress("0x" + "9".repeat(64));
  for (const options of [
    { call: "set_strategy" },
    { target: other },
    { gasOwner: main },
    { budget: 50_000_001n },
    { price: 100_001n },
    { chain: "EGLtK6xRxhv1j4mEDZGPmwKCzh6CZUjNfMmrYdcwbP5t" },
    { maxEpoch: 902 },
    { amount: 0n },
    { extra: true },
    { call: "revoke_strategy", types: ["u64", "bool"] },
    { call: "revoke_strategy", types: ["vector<u8>", "0x2::sui::SUI"] },
  ] satisfies Build[]) {
    assert.equal(checkOwnerAction(await build(options)), null, JSON.stringify(options, (_, v) => typeof v === "bigint" ? String(v) : v));
  }
  const bytes = await build();
  assert.equal(checkOwnerAction(Uint8Array.from([...bytes, 0])), null);
  assert.equal(checkOwnerAction(Uint8Array.from([1, 2, 3])), null);
});

const AddressAliases = bcs.struct("AddressAliases", {
  id: bcs.Address,
  aliases: bcs.struct("VecSet<address>", { contents: bcs.vector(bcs.Address) }),
});

function client(aliases: readonly string[] | null, vaultOwner = ai, epoch = "900") {
  const setId = aliasSetId(ai);
  return {
    core: {
      getCurrentSystemState: async () => ({ systemState: { epoch } }),
      getObjects: async () => ({
        objects: [
          aliases === null
            ? Object.assign(new Error("not found"), { reason: "notFound" })
            : {
                objectId: setId,
                type: "0x2::address_alias::AddressAliases",
                owner: { $kind: "ConsensusAddressOwner", ConsensusAddressOwner: { owner: ai, startVersion: "1" } },
                content: AddressAliases.serialize({ id: setId, aliases: { contents: [...aliases] } }).toBytes(),
              },
          {
            objectId: vault,
            type: `${pkg}::vault::Vault`,
            owner: { $kind: "Shared", Shared: { initialSharedVersion: "12" } },
            content: Uint8Array.from([...bcs.Address.serialize(vault).toBytes(), ...bcs.Address.serialize(vaultOwner).toBytes(), 1, 2, 3]),
          },
        ],
      }),
    },
  };
}

async function ready(chain: ReturnType<typeof client>, signer = main) {
  const checked = checkOwnerAction(await build()) as CheckedAction;
  // @ts-expect-error: a stub with only the two reads the page makes.
  return readiness(checked, await readChain(chain, checked), signer, ai);
}

test("Main signs only when it is in the AI wallet's alias set, for the AI wallet's vault, in the build epoch", async () => {
  assert.deepEqual(await ready(client([ai, main])), { kind: "ready" });
  assert.deepEqual(await ready(client([ai])), { kind: "alias" });
  assert.deepEqual(await ready(client(null)), { kind: "alias" });
  assert.deepEqual(await ready(client([ai, main]), ai), { kind: "alias" });
  assert.deepEqual(await ready(client([ai, main], main)), { kind: "vault" });
  assert.deepEqual(await ready(client([ai, main], ai, "901")), { kind: "stale" });
  const checked = checkOwnerAction(await build()) as CheckedAction;
  // @ts-expect-error: a stub with only the two reads the page makes.
  const view = await readChain(client([ai, main]), checked);
  assert.deepEqual(readiness(checked, view, main, main), { kind: "account" });
  assert.deepEqual(readiness(checked, view, main, null), { kind: "account" });
});

test("types read as module and name", () => {
  assert.equal(typeName("0x5::blast::Blast"), "blast::Blast");
  assert.equal(typeName("0x5::m::Venue<0x2::sui::SUI>"), "m::Venue");
});

test("SUI amounts are exact", () => {
  assert.equal(suiText(1_500_000_000n), "1.5");
  assert.equal(suiText(1n), "0.000000001");
  assert.equal(suiText(12_000_000_000_000n), "12,000");
});
