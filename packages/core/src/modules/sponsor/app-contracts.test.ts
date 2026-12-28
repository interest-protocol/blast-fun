import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { BLAST_DEPLOYMENTS } from "@interest-protocol/blast-sdk/deployments";

import { AFTERMATH_DAO_PACKAGE, AFTERMATH_DAO_SWAP_CALL } from "./aftermath-dao.ts";
import { APP_CONTRACTS, appRouteRefusal, tradeEnd, type AppContracts } from "./app-contracts.ts";
import { endingAt } from "./end-time.ts";
import { SPONSOR_FRAMEWORK_CALLS } from "./framework-calls.ts";
import { SPONSOR_SWAP_CALLS } from "./swap-calls.ts";

const list = APP_CONTRACTS.get(1)!;
const address = (digit: string) => `0x${digit.repeat(64)}`;
const packageOf = (name: string) => list.sui.trade.find((call) => call.target.includes(name))!.target.split("::")[0]!;
const route = (...packages: string[]) => ({ aggregatorPackage: packageOf("::router::"), paths: packages.map((publishedAt) => ({ publishedAt })) });

test("a published list never changes: a new package gets a new number", () => {
  const digests = ["1", "2"].map((number) => createHash("sha256").update(readFileSync(new URL(`./app-contracts/${number}.json`, import.meta.url))).digest("hex"));
  assert.deepEqual(digests, [
    "648ff06f7a15106d837c43d49115409a0d28a6bc04fd7223b188c066d71dde68",
    "89c6a454ce27c180939f74f7788fda8cb07d971d5ef2eeeeedb514886cf22ce2",
  ]);
});

test("the second list is the first with the other launchpads' trades beside it", () => {
  const { launchpads, ...rest } = APP_CONTRACTS.get(2)!.sui;
  assert.deepEqual(rest, list.sui);
  assert.deepEqual(launchpads?.map(({ pad }) => pad), ["popular", "suipump"]);
});

test("a trade's end is the listed three calls, whatever number the clock has, and nothing else", () => {
  const input = (at: number) => ({ $kind: "Input" as const, Input: at });
  const kindWith = (inputs: unknown[]) => bcs.TransactionKind.serialize({ ProgrammableTransaction: { inputs, commands: [{ SplitCoins: { coin: { GasCoin: true }, amounts: [input(0)] } }] } } as never).toBytes();
  const pure = { Pure: { bytes: bcs.u64().serialize(5).toBase64() } };
  const clock = { Object: { SharedObject: { objectId: "0x6", initialSharedVersion: "1", mutable: false } } };
  for (const inputs of [[pure], [pure, clock]]) {
    const kind = bcs.TransactionKind.parse(endingAt(kindWith(inputs), 1_800_000_000_123));
    const read = tradeEnd(kind, 1)!;
    assert.equal(read.endMs, 1_800_000_000_123);
    assert.equal(read.rest.commands.length, 1);
    const { commands, inputs: named } = kind.ProgrammableTransaction!;
    const ofClock = named.find(({ Object: object }) => object)!.Object!.SharedObject!;
    ofClock.objectId = address("7");
    assert.equal(tradeEnd(kind, 1), null, "another clock");
    ofClock.objectId = "0x6";
    commands.unshift(commands[1]!);
    assert.equal(tradeEnd(kind, 1), null, "the clock is read twice, and the results moved");
  }
  assert.equal(tradeEnd(bcs.TransactionKind.parse(kindWith([pure])), 1), null);
});

test("the list says what the server's own checks say about each function", () => {
  const derived = [...SPONSOR_SWAP_CALLS, ...SPONSOR_FRAMEWORK_CALLS, AFTERMATH_DAO_SWAP_CALL];
  for (const call of list.sui.trade.filter(({ target }) => !target.includes("::launch::"))) {
    const own = derived.find(({ target }) => target === call.target || target === call.target.split("::").slice(1).join("::"))!;
    assert.deepEqual(call.arguments.map(({ kinds }) => kinds), own.argumentKinds, call.target);
    assert.equal(call.type_arguments, own.typeArgumentCount, call.target);
    assert.deepEqual(call.arguments.flatMap(({ kinds, object }, position) => kinds.includes("shared") ? [{ position, objectId: object ?? null }] : []), own.sharedObjects, call.target);
  }
  assert.equal(packageOf("::swap_exact_in"), AFTERMATH_DAO_PACKAGE);

  const { packages, sharedObjects } = BLAST_DEPLOYMENTS.mainnet!;
  for (const name of ["buy", "sell"]) {
    const call = list.sui.trade.find(({ target }) => target.endsWith(`::launch::${name}`))!;
    assert.equal(call.target.split("::")[0], packages.launchpad.packageId);
    assert.deepEqual(call.arguments.map(({ object }) => object), [undefined, sharedObjects.launchpad.packageVersion.objectId, sharedObjects.launchpad.runtimeConfig.objectId, undefined, undefined]);
  }
});

test("a route through a package the app does not know is refused, and says when a newer app knows it", () => {
  const upgraded = address("9");
  const newer: AppContracts = { ...list, contracts_version: 2, sui: { ...list.sui, trade: [...list.sui.trade, { ...list.sui.trade[0]!, target: `${upgraded}::cetus::swap` }] } };
  const lists = new Map([[1, list], [2, newer]]);
  assert.equal(appRouteRefusal(route(packageOf("::cetus::"), packageOf("::bluefin::"), AFTERMATH_DAO_PACKAGE), 1), null);
  assert.equal(appRouteRefusal(route(upgraded), 1), "no_route");
  assert.equal(appRouteRefusal(route(upgraded), 1, lists), "app_update_needed");
  assert.equal(appRouteRefusal(route(upgraded), 2, lists), null);
  assert.equal(appRouteRefusal(route(address("8")), 1, lists), "no_route");
  assert.equal(appRouteRefusal({ ...route(), aggregatorPackage: address("8") }, 1), "no_route");
  assert.equal(appRouteRefusal(route(packageOf("::cetus::")), 3, lists), "no_route", "an app ahead of this server");
});
