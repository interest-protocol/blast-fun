import assert from "node:assert/strict";
import test from "node:test";
import { defineBlastDeployment, evaluateProtocolAccess, observeDeploymentRuntime } from "@interest-protocol/blast-sdk/deployments";
import { launchBcs, launchpadEventBcs } from "@interest-protocol/blast-sdk/launchpad";
import type { ClientWithCoreApi, SuiClientTypes } from "@mysten/sui/client";
import { normalizeSuiAddress, SUI_TYPE_ARG } from "@mysten/sui/utils";
import { createTradeFixtureChain, TRADE_LAUNCH_ID, TRADE_MEME_TYPE } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { confirmCoinEdit, submitCoinEdit } from "./edit-submit.ts";
import { createFixtureChain, fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { checkEdit, coinEditAdapter, editCompletion, editProblem, readEditAuthority } from "./coin-edit.ts";

const deployment = defineBlastDeployment(NON_PRODUCTION_MANIFEST);
const pkg = deployment.packages.launchpad.originalPackageId;
const owner = normalizeSuiAddress("0x745");
const capId = normalizeSuiAddress("0x746");
const target = { launchId: TRADE_LAUNCH_ID, capId, coinType: TRADE_MEME_TYPE };
const before = { name: "Toad", description: "Toad on Sui", iconUrl: "https://example.com/toad.png" };
const after = { ...before, name: "New Toad" };

async function fixture({ holder = owner, kind = "CreatorMetadataCap", pointer = capId, migrated = false } = {}) {
  const { client } = createTradeFixtureChain({ lifecycle: migrated ? "Migrated" : "Live" });
  const { object } = await client.core.getObject({ objectId: target.launchId, include: { content: true } });
  const parsed = launchBcs.parse(object.content!);
  const updated = launchBcs.serialize({ ...parsed, creator_metadata_cap_id: pointer }).toBytes();
  const cap = { objectId: capId, version: "6", digest: "BMwg3HvPTPQaKr9Lnk5jjNkw1bseCftzVgdaGksass4W", type: `${pkg}::creator_authority::${kind}<${target.coinType}>`, owner: { $kind: "AddressOwner", AddressOwner: holder } };
  const mock = createFixtureChain();
  const core = {
    ...mock.client.core,
    getObject: async () => ({ object: { ...object, content: updated } }),
    getObjects: async ({ objectIds }: { objectIds: string[] }) => {
      const { objects } = await mock.client.core.getObjects({ objectIds });
      return { objects: objects.map((item, index) => {
        if (!(item instanceof Error)) return item;
        if (objectIds[index] === capId) return cap;
        return { objectId: objectIds[index], type: `0x2::coin_registry::Currency<${target.coinType}>`, owner: { $kind: "Shared", Shared: { initialSharedVersion: "1" } } };
      }) };
    },
    getCoinMetadata: async () => ({ coinMetadata: before }),
  };
  return { client: { core } as unknown as ClientWithCoreApi, deployment, calls: mock.calls, cap };
}

test("edit requires the current metadata object for this launch, token and wallet", async () => {
  for (const migrated of [false, true]) {
    const chain = await fixture({ migrated });
    assert.equal(await checkEdit(chain, target, before, owner), true);
    assert.equal(await checkEdit(chain, target, after, owner), false);
    assert.equal(await readEditAuthority(chain, { ...target, coinType: SUI_TYPE_ARG }), null);
  }
  assert.equal(await readEditAuthority(await fixture({ kind: "CurveFeeCap" }), target), null);
  assert.equal(await readEditAuthority(await fixture({ pointer: owner }), target), null);
  assert.equal(await checkEdit(await fixture({ holder: capId }), target, before, owner), false);
});

test("coin metadata is one SDK transaction with only the changed setters", async () => {
  const chain = await fixture();
  const adapter = coinEditAdapter(target);
  const runtime = await observeDeploymentRuntime(chain.client, deployment);
  const access = evaluateProtocolAccess({ manifest: deployment, mode: "non-production", runtime });
  assert.equal(access.signing, "enabled");
  const context = { ...chain, access, signer: { ...fixtureWalletSigner(), address: owner }, input: { before, after } };
  const { value } = await adapter.readFresh(context);
  assert.ok(value);
  assert.equal(adapter.eligibility(value, context).eligible, true);
  assert.equal(adapter.eligibility({ ...value, owner: capId }, context).eligible, false);
  assert.equal(adapter.eligibility({ ...value, current: after }, context).eligible, false);
  assert.equal(adapter.eligibility(value, { ...context, input: { before, after: before } }).eligible, false);
  const tx = adapter.build(value, context);
  assert.deepEqual(tx.getData().commands.map(c => c.MoveCall?.function), ["set_name"]);
  const all = { ...after, description: "", iconUrl: "https://example.com/new.png" };
  const commands = adapter.build(value, { ...context, input: { before, after: all } }).getData().commands;
  assert.deepEqual(commands.map(c => c.MoveCall?.function), ["set_name", "set_description", "set_icon_url"]);
  for (const invalid of ["http://example.org", "javascript:void(0)", "https://a:b@example.com"]) {
    const input = { before, after: { ...after, iconUrl: invalid } };
    assert.equal(editProblem(input)?.action, "Check the logo link");
    const refused = adapter.eligibility(value, { ...context, input });
    assert.equal(refused.eligible ? null : refused.message, "Use an HTTPS image link without login details.");
  }
  const nameless = adapter.eligibility(value, { ...context, input: { before, after: { ...after, name: " " } } });
  assert.equal(nameless.eligible ? null : nameless.message, "Enter a coin name.");
  assert.equal(editProblem({ before: { ...before, iconUrl: "https://example.com/a.png" }, after: { ...after, iconUrl: "" } })?.action, "Add a logo link");
});

test("only the correct checkpointed metadata event confirms the reviewed values", () => {
  const expected = editCompletion(deployment, target, after);
  assert.equal(expected.kind, "check");
  const event: SuiClientTypes.EventEntry = {
    packageId: pkg, module: "launch", sender: owner, eventIndex: 0, checkpoint: "12", json: null,
    transactionDigest: "BMwg3HvPTPQaKr9Lnk5jjNkw1bseCftzVgdaGksass4W",
    eventType: `${pkg}::events::MemeMetadataUpdated<${target.coinType},${SUI_TYPE_ARG}>`,
    bcs: launchpadEventBcs.MemeMetadataUpdated.serialize({ launch_id: target.launchId, name: after.name, description: after.description, icon_url: after.iconUrl }).toBytes(),
  };
  const tx = { digest: event.transactionDigest, events: [event], status: { success: true as const, error: null } };
  assert.equal(expected.check(tx), true);
  for (const other of [editCompletion(deployment, target, before), editCompletion(deployment, { ...target, launchId: owner }, after)]) {
    assert.equal(other.kind, "check");
    assert.equal(other.check(tx), false);
  }
});

test("a transfer during the wallet prompt stops a prepared edit before submission", async () => {
  const signer = fixtureWalletSigner({ onRequest: () => { chain.cap.owner.AddressOwner = owner; } });
  const chain = await fixture({ holder: signer.address });
  let recorded = false;
  const result = await submitCoinEdit({
    chain: { client: chain.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" },
    signer, target, input: { before, after }, reviewId: "edit", current: () => true,
    readActive: async () => ({ address: signer.address, signer: signer.kind }),
    status: () => {}, remember: () => { recorded = true; },
  });
  assert.equal(chain.calls.simulate, 1, JSON.stringify(result));
  assert.equal(chain.cap.owner.AddressOwner, owner);
  assert.ok(result.error);
  assert.equal(recorded, false);
  assert.equal(chain.calls.execute, 0);
});

test("the approved edit is recorded once before submission and checked by digest", async () => {
  const signer = fixtureWalletSigner();
  const chain = await fixture({ holder: signer.address });
  let digest = "";
  let sent = 0;
  let checked = 0;
  const client = { core: {
    ...chain.client.core,
    executeTransaction: async () => {
      assert.ok(digest);
      sent++;
    },
    waitForTransaction: async (request: { digest: string }) => {
      assert.equal(request.digest, digest);
      checked++;
      return { Transaction: {
        digest, checkpoint: "12", effects: { transactionDigest: digest, status: { success: true, error: null } },
        events: [{
          packageId: pkg, module: "launch", sender: signer.address,
          eventType: `${pkg}::events::MemeMetadataUpdated<${target.coinType},${SUI_TYPE_ARG}>`,
          bcs: launchpadEventBcs.MemeMetadataUpdated.serialize({ launch_id: target.launchId, name: after.name, description: after.description, icon_url: after.iconUrl }).toBytes(),
        }],
      } };
    },
  } } as unknown as ClientWithCoreApi;
  const config = { client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" as const };
  const result = await submitCoinEdit({
    chain: config, signer, target, input: { before, after }, reviewId: "edit", current: () => true,
    readActive: async () => ({ address: signer.address, signer: signer.kind }),
    status: () => {}, remember: (value) => { assert.equal(digest, ""); digest = value; },
  });
  assert.equal(result.digest, digest);
  assert.equal((await confirmCoinEdit(config, deployment, target, { digest, after })).status, "succeeded");
  assert.deepEqual([chain.calls.simulate, sent, checked], [1, 1, 1]);
});
