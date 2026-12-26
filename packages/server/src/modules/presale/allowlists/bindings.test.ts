import assert from "node:assert/strict";
import test from "node:test";

import { allowlistedEligibility, openEligibility } from "@interest-protocol/blast-sdk/presale";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import { presaleIdentityFixture } from "../../../../../core/test/fixtures/modules/presale/deployment/fixtures.ts";
import { presaleFixtureObjectId, readPresaleDeploymentIdentity } from "@blast/core/modules/presale/deployment/service.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { fixturePresaleId, presaleChainFixture } from "../../../../../core/test/fixtures/modules/presale/allowlists/fixtures.ts";
import { presaleEligibilityReader } from "./eligibility.ts";

const state = readPresaleDeploymentIdentity({ PRESALE_DEPLOYMENT_MANIFEST: JSON.stringify(presaleIdentityFixture()) });
assert.ok(state.status === "ready");
const identity = state.identity;
const ROOT = "4c".repeat(32);

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof PresaleRouteError, String(error));
    return error.code;
  }
  return "resolved";
}

test("the eligibility reader returns a sale's on-chain eligibility through the SDK's PresaleClient", async () => {
  const node = presaleChainFixture();
  const read = presaleEligibilityReader({ client: () => node });
  const allowlisted = node.createPresale("unit-allowlisted", allowlistedEligibility(ROOT, 7n));
  const open = node.createPresale("unit-open", openEligibility(10n, 5n, 1n));
  assert.deepEqual(await read(identity, allowlisted), { kind: "allowlisted", root: ROOT, leafCount: 7n });
  assert.deepEqual(await read(identity, open), { kind: "open", walletCap: 10n, maxParticipants: 5n, minCommitment: 1n });
  assert.equal(node.reads, 2);
});

test("no such presale is null: a missing object, another package's type, an owned object", async () => {
  const node = presaleChainFixture();
  const read = presaleEligibilityReader({ client: () => node });
  const sale = node.createPresale("unit-template", allowlistedEligibility(ROOT, 7n));
  const { content } = (await node.core.getObject({ objectId: sale, include: { content: true } })).object;
  const foreign = fixturePresaleId("unit-foreign");
  node.putObject(foreign, { type: `0x${"a".repeat(64)}::blast_presale::Presale<0x2::sui::SUI, 0x2::sui::SUI>`, content, shared: true });
  const policy = presaleFixtureObjectId("creation-policy");
  node.putObject(policy, { type: `${identity.presale.originalPackageId}::creation_policy::CreationPolicy`, content: new Uint8Array(), shared: true });
  const owned = fixturePresaleId("unit-owned");
  node.putObject(owned, { type: `${identity.presale.originalPackageId}::blast_presale::Presale<0x2::sui::SUI, 0x2::sui::SUI>`, content, shared: false });
  for (const objectId of [fixturePresaleId("unit-missing"), foreign, policy, owned]) {
    assert.equal(await read(identity, objectId), null, objectId);
  }
});

test("a node that is absent, failing or slow is deployment_unavailable", async () => {
  const failing = presaleChainFixture();
  failing.failing = true;
  assert.equal(await code(presaleEligibilityReader({ client: () => null })(identity, fixturePresaleId("x"))), "deployment_unavailable");
  assert.equal(await code(presaleEligibilityReader({ client: () => failing })(identity, fixturePresaleId("x"))), "deployment_unavailable");
  const hanging = { core: { getObject: () => new Promise<never>(() => undefined) } } as unknown as ClientWithCoreApi;
  const started = Date.now();
  assert.equal(await code(presaleEligibilityReader({ client: () => hanging, timeoutMs: 50 })(identity, fixturePresaleId("x"))), "deployment_unavailable");
  assert.ok(Date.now() - started < 2_000);
});
