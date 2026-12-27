import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { BLAST_DEPLOYMENTS } from "@interest-protocol/blast-sdk/deployments";

import { AFTERMATH_DAO_PACKAGE, AFTERMATH_DAO_SWAP_CALL } from "./aftermath-dao.ts";
import { APP_CONTRACTS, appRouteRefusal, type AppContracts } from "./app-contracts.ts";
import { SPONSOR_FRAMEWORK_CALLS } from "./framework-calls.ts";
import { SPONSOR_SWAP_CALLS } from "./swap-calls.ts";

const list = APP_CONTRACTS.get(1)!;
const address = (digit: string) => `0x${digit.repeat(64)}`;
const packageOf = (name: string) => list.sui.trade.find((call) => call.target.includes(name))!.target.split("::")[0]!;
const route = (...packages: string[]) => ({ aggregatorPackage: packageOf("::router::"), paths: packages.map((publishedAt) => ({ publishedAt })) });

test("a published list never changes: a new package gets a new number", () => {
  const digests = ["1", "2"].map((number) => createHash("sha256").update(readFileSync(new URL(`./app-contracts/${number}.json`, import.meta.url))).digest("hex"));
  assert.deepEqual(digests, [
    "b846f985ba4ae2988a1fef601de35d7f99a724dc5c9dcbe235bac9960dc55f16",
    "036f68f1f8a077cad100089bad3f46fc0a3e05210df5c9f0082da88ae495cebc",
  ]);
});

test("the second list is the first with the other launchpads' trades beside it", () => {
  const { launchpads, ...rest } = APP_CONTRACTS.get(2)!.sui;
  assert.deepEqual(rest, list.sui);
  assert.deepEqual(launchpads?.map(({ pad }) => pad), ["popular", "suipump"]);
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
