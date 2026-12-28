import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { BLAST_DEPLOYMENTS } from "@interest-protocol/blast-sdk/deployments";

import { AFTERMATH_DAO_PACKAGE, AFTERMATH_DAO_SWAP_CALL } from "./aftermath-dao.ts";
import { APP_CONTRACTS, appRouteRefusal, evaluateAppTrade, perpsTypeOf, tradeEnd, type AppContracts } from "./app-contracts.ts";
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
    "71dd370f54b166409efe19c829f3f68c85910b70dd6ca124522d5e7291ad8798",
    "a291c52151f81f81a9c4cd09fd0e958b2f8273f08a1dbaac289766ac621b1320",
  ]);
});

test("the second list is the first with the other launchpads' trades and the perps beside it", () => {
  const { launchpads, perps, ...rest } = APP_CONTRACTS.get(2)!.sui;
  assert.deepEqual(rest, list.sui);
  assert.deepEqual(launchpads?.map(({ pad }) => pad), ["popular", "suipump"]);
  assert.deepEqual(perps?.map(({ venue }) => venue), ["aftermath", "parchment"]);
});

test("a spot trade can never use a perps call, and no listed perps call takes a Blast fee", () => {
  const { trade, launchpads, perps } = APP_CONTRACTS.get(2)!.sui;
  const spot = new Set([...trade, ...launchpads!.flatMap((pad) => pad.trade)].map(({ target }) => target));
  const framework = [address("0").replace(/0$/, "1"), address("0").replace(/0$/, "2")];
  const calls = perps!.flatMap((venue) => venue.calls).filter(({ target }) => !framework.includes(target.split("::")[0]!));
  assert.ok(calls.length > 20);
  for (const { target } of calls) {
    assert.equal(spot.has(target), false, target);
    const [packageId, module, name] = target.split("::");
    const kind = bcs.TransactionKind.parse(bcs.TransactionKind.serialize({ ProgrammableTransaction: { inputs: [], commands: [
      { MoveCall: { package: packageId!, module: module!, function: name!, typeArguments: [], arguments: [] } },
    ] } }).toBytes());
    assert.equal(evaluateAppTrade({ kind, sender: address("a"), contractsVersion: 2 }).refusal, "no_route", target);
  }
  assert.equal(calls.some(({ target }) => /integrator|approve_builder/.test(target)), false);
  const open = calls.find(({ target }) => target.endsWith("::order::request_open"))!;
  assert.equal(open.arguments.find(({ name }) => name === "builder")?.none, true);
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
test("every type a perps call names is written out in full, and an unknown name is refused", () => {
  for (const venue of APP_CONTRACTS.get(2)!.sui.perps!) {
    const names = [...venue.calls.flatMap((call) => call.type_arguments), ...(venue.price_object ? [venue.price_object.key_type] : [])];
    for (const name of names) assert.match(perpsTypeOf(venue, name), /^(u256|0x[0-9a-f]{64}::\w+::\w+(<.+>)?)$/, name);
    assert.throws(() => perpsTypeOf(venue, "unknown"));
  }
});
