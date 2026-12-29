import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import test from "node:test";
import { deriveObjectID } from "@mysten/sui/utils";

import { tradeEnd } from "@blast/core/modules/sponsor/app-contracts.ts";

import { aftermathSamples, decoded } from "../../../../../../test/fixtures/modules/social/app-samples/aftermath.ts";
import { feeSamples } from "../../../../../../test/fixtures/modules/social/app-samples/aftermath-fee.ts";
import { waitingSamples } from "../../../../../../test/fixtures/modules/social/app-samples/aftermath-waiting.ts";
import { ACCOUNT_CAP_TYPE, AFTERMATH_TYPES, REGISTRY } from "@blast/core/modules/perps/aftermath/contract.ts";
import { marginRatio } from "@blast/core/modules/perps/aftermath/calls.ts";

const FOLDER = new URL("../../../../../../test/fixtures/modules/social/app-samples/", import.meta.url);
const samples = new Map([...await aftermathSamples(), ...await waitingSamples(), ...await feeSamples()]);
type File = { good: { to_approve: { bytes: string } }[]; refuse: { name: string; to_approve: { bytes: string } }[] };

const endOf = (bytes: string) => tradeEnd(decoded(bytes).kind, 1);
/** Without the three calls at the end, which every transaction has. */
const programOf = (file: string, good = 0) => endOf((samples.get(file) as File).good[good]!.to_approve.bytes)!.rest;
const callsIn = (file: string) => programOf(file).commands.map(({ MoveCall: call, $kind }) => call?.function ?? $kind);

/** The iPhone app checks its own code against these files, so a change here is a change for the app. Write them with WRITE_APP_SAMPLES=1. */
for (const [name, sample] of samples) {
  test(`${name}.json is what the server builds`, async () => {
    const path = new URL(`${name}.json`, FOLDER);
    if (process.env.WRITE_APP_SAMPLES) await writeFile(path, `${JSON.stringify(sample, null, 2)}\n`);
    assert.deepEqual(JSON.parse(JSON.stringify(sample)), JSON.parse(await readFile(path, "utf8")));
  });
}

test("every refused sample differs from the good one, and from the other refused ones", () => {
  for (const [name, sample] of samples) {
    if (!("refuse" in sample)) continue;
    const { good, refuse } = sample as File;
    const all = [...good, ...refuse].map(({ to_approve }) => to_approve.bytes);
    assert.equal(new Set(all).size, all.length, name);
  }
});

test("every good sample stops by Sui's clock, and only the ones that change the end don't", () => {
  for (const [name, sample] of samples) {
    if (!("refuse" in sample)) continue;
    const { good, refuse } = sample as File & { refuse: { check: string }[] };
    for (const { to_approve } of good) assert.equal(endOf(to_approve.bytes)?.endMs, 1_798_410_150_000, name);
    for (const { check, name: change, to_approve } of refuse) assert.equal(endOf(to_approve.bytes)?.endMs === 1_798_410_150_000, check !== "end", `${name}: ${change}`);
  }
});

test("a first trade makes the account, trades and hands over the key in one transaction", () => {
  assert.deepEqual(callsIn("sui-aftermath-first-trade"), [
    "create_account", "SplitCoins", "deposit_collateral", "create_market_position", "allocate_collateral", "set_position_initial_margin_ratio", "none", "start_session",
    "place_limit_order", "end_session", "share", "consume_policy_and_share_account", "single_owner", "public_party_transfer",
  ]);
});

test("a transaction that makes an account holds the steps of its trade and nothing else", () => {
  const steps = new Set([
    ...callsIn("sui-aftermath-first-trade"), "MergeCoins", "add_integrator_config", "create_integrator_info", "create_stop_order_ticket",
  ]);
  const makers = [...samples].filter(([name, sample]) => "good" in sample && callsIn(name).includes("create_account")).map(([name]) => name);
  assert.ok(makers.length >= 2);
  for (const name of makers) {
    const calls = callsIn(name);
    for (const once of ["create_account", "public_party_transfer"]) assert.equal(calls.filter((step) => step === once).length, 1, once);
    assert.deepEqual(calls.filter((step) => !steps.has(step)), [], name);
  }
});

test("an opening first clears what an old position left, and a full close clears its own", () => {
  const open = callsIn("sui-aftermath-open");
  const close = callsIn("sui-aftermath-close");
  for (const step of ["cancel", "cancel_orders"]) {
    assert.ok(open.indexOf(step) >= 0 && open.indexOf(step) < open.indexOf("start_session"), step);
    assert.ok(close.includes(step), step);
  }
  assert.ok(close.indexOf("cancel_orders") < close.indexOf("start_session"));
});

test("only a stop's ticket touches the coin that pays the network fee", () => {
  for (const [name, sample] of samples) {
    if (!("good" in sample)) continue;
    const { commands } = programOf(name);
    const uses = commands.filter((command) => JSON.stringify(command).includes("GasCoin"));
    const tickets = commands.filter(({ MoveCall: call }) => call?.function === "create_stop_order_ticket" || (call?.module === "stop_orders" && call.function === "cancel"));
    assert.equal(uses.length, tickets.length, name);
  }
});

test("leverage never asks for more than the market allows", () => {
  assert.equal(marginRatio(5), 200_000_000_000_000_000n);
  assert.equal(marginRatio(3), 333_333_333_333_333_334n);
  assert.throws(() => marginRatio(0), RangeError);
  assert.throws(() => marginRatio(2.5), RangeError);
});

test("the ids of a real account follow from its number", () => {
  const account = deriveObjectID(REGISTRY.objectId, `${AFTERMATH_TYPES}::keys::AccountKey`, new Uint8Array([0x80, 0x09, 0, 0, 0, 0, 0, 0]));
  assert.equal(account, "0x5546dc81bc57cf41356b15b9c055eececb152ca786f0b3c6785eacac7122af8c");
  assert.equal(deriveObjectID(account, ACCOUNT_CAP_TYPE.replace("::AuthorityCap<", "::AuthorityCapKey<"), new Uint8Array([0])), "0x924355df707f8784104b7b894a51bdc910ae5f0d4d4cb139ef0379fa0c02dfb9");
});
