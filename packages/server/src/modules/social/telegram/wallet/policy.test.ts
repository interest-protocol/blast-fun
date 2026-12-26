import assert from "node:assert/strict";
import test from "node:test";

import { enrollment, policyName } from "../auto-config.ts";
import { autoPolicy } from "./provider.ts";

const hex = (c: string) => "0x" + c.repeat(64);
const base = {
  coinType: hex("1") + "::coin::COIN",
  launchId: hex("2"),
  address: hex("3"),
  signerId: "signer",
  policyId: "policy",
  expiresAtMs: 1_900_000_000_000,
  signerKeyHash: "a".repeat(64),
  grantHash: "b".repeat(64),
} as const;

const rule = (conditions: unknown[]) => ({
  method: "signTransactionBytes",
  action: "ALLOW",
  conditions,
});
const expiry = { field_source: "system", field: "current_unix_timestamp", operator: "lt", value: "1900000000" };
const transfer = {
  field_source: "sui_transfer_objects_command",
  field: "recipient",
  operator: "eq",
  value: base.address,
};
const policy = (grant: typeof base & { scope?: "any" }, conditions: unknown[]) => ({
  id: "policy",
  name: policyName(grant),
  owner_id: "owner",
  version: "1.0",
  chain_type: "sui",
  rules: [rule(conditions)],
});

test("a default grant needs the transfer-only policy, unchanged in name", () => {
  const grant = enrollment.parse(base);
  assert.equal(grant.scope, undefined);
  const schema = autoPolicy({ ...grant, policyId: "policy", expiresAtMs: base.expiresAtMs }, "owner");
  assert.ok(schema.safeParse(policy(base, [expiry, transfer])).success);
  assert.ok(!schema.safeParse(policy(base, [expiry])).success);
});

test("an any-scope grant needs exactly the expiry-only policy, under its own name", () => {
  const wide = { ...base, scope: "any" as const };
  const grant = enrollment.parse(wide);
  assert.notEqual(policyName(wide), policyName(base));
  const schema = autoPolicy({ ...grant, policyId: "policy", expiresAtMs: base.expiresAtMs }, "owner");
  assert.ok(schema.safeParse(policy(wide, [expiry])).success);
  // Never without expiry, never under the default grant's name.
  assert.ok(!schema.safeParse(policy(wide, [])).success);
  assert.ok(!schema.safeParse({ ...policy(wide, [expiry]), name: policyName(base) }).success);
  assert.ok(!schema.safeParse(policy(wide, [expiry, transfer])).success);
});

test("supervised grants can't carry a scope", () => {
  const supervised = {
    ...base,
    supervised: true,
    policyId: null,
    expiresAtMs: null,
    terms: { repeat: true, maxAmount: "1", slippageBps: 100, maxFeeBps: 100, gasBudgetMist: "1000000" },
  };
  assert.ok(enrollment.safeParse(supervised).success);
  assert.ok(!enrollment.safeParse({ ...supervised, scope: "any" }).success);
});
