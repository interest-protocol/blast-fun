import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";

import { normalizeStructTag } from "@mysten/sui/utils";

import { shortAddress } from "../format.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "./coin-types.ts";
import { COIN_TYPE, COIN_TYPE_WITH_GENERICS, SUI_OBJECT_ID_PATTERN, isWholeSuiAddressInput, readSuiAddress, suiAddressProblem, wholeSuiAddressProblem } from "./ids.ts";

const HEX = "ab".repeat(32);

test("SUI_OBJECT_ID_PATTERN accepts only the canonical lowercase spelling", () => {
  assert.ok(SUI_OBJECT_ID_PATTERN.test(`0x${HEX}`));
  for (const value of [HEX, `0x${HEX.toUpperCase()}`, `0x${HEX}0`, "0x2", ` 0x${HEX}`]) {
    assert.equal(SUI_OBJECT_ID_PATTERN.test(value), false, value);
  }
});

test("COIN_TYPE accepts a canonical struct tag and bounds each identifier at 128 characters", () => {
  assert.ok(COIN_TYPE.test(`0x${HEX}::coin::COIN`));
  assert.ok(COIN_TYPE.test(`0x${HEX}::${"m".repeat(128)}::${"N".repeat(128)}`));
  for (const value of [`0x${HEX}::${"m".repeat(129)}::N`, `0x${HEX}::coin::COIN<u8>`, "0x2::sui::SUI", `0x${HEX}::9coin::COIN`]) {
    assert.equal(COIN_TYPE.test(value), false, value);
  }
});

test("COIN_TYPE_WITH_GENERICS adds only an optional type-argument suffix to COIN_TYPE", () => {
  assert.ok(COIN_TYPE_WITH_GENERICS.test(`0x${HEX}::coin::COIN`));
  assert.ok(COIN_TYPE_WITH_GENERICS.test(`0x${HEX}::pool::Pool<0x2::sui::SUI>`));
  assert.equal(COIN_TYPE_WITH_GENERICS.test(`0x${HEX}::${"m".repeat(129)}::N<u8>`), false);
});

test("published JSON Schemas bound coin-type identifiers as the code does", () => {
  const root = new URL("../../", import.meta.url);
  const files = globSync("modules/**/schemas/**/*.schema.json", { cwd: root });
  assert.ok(files.length > 0);
  for (const file of files) {
    const text = readFileSync(new URL(file, root), "utf8");
    assert.equal(text.includes("[A-Za-z0-9_]*::"), false, file);
  }
});

test("isWholeSuiAddressInput takes typed input in either case, trimmed", () => {
  assert.ok(isWholeSuiAddressInput(`  0x${HEX.toUpperCase()} `));
  assert.equal(isWholeSuiAddressInput("0x2"), false);
});

test("readSuiAddress writes only a system address out, and says what any other text is", () => {
  const system = (tail: string) => ({ kind: "system", address: `0x${tail.padStart(64, "0")}` });
  const lostOne = "1 character missing. If it starts with 0, add the 0 after 0x";
  for (const [text, read, problem, paidProblem] of [
    ["0x2", system("2"), null, "Not a wallet"],
    [" 0x0002 ", system("2"), null, "Not a wallet"],
    [`0x${"0".repeat(40)}2`, system("2"), null, "Not a wallet"],
    ["0xDEE9", system("dee9"), null, "Not a wallet"],
    [system("dee9").address, system("dee9"), null, null],
    [`0x${HEX.toUpperCase()}`, { kind: "wallet", address: `0x${HEX}` }, null, null],
    ["0x12345", { kind: "missing", count: 59 }, "59 characters missing", "59 characters missing"],
    [`0x${HEX.slice(2)}`, { kind: "missing", count: 2 }, "2 characters missing", "2 characters missing"],
    [`0x${HEX.slice(1)}`, { kind: "missing", count: 1 }, lostOne, lostOne],
  ] as const) {
    assert.deepEqual([readSuiAddress(text), suiAddressProblem(text), wholeSuiAddressProblem(text)], [read, problem, paidProblem], text);
  }
  for (const text of [`0x${HEX}0`, "0xzz", "0x", "2", "", "kai.sui"]) {
    assert.deepEqual([readSuiAddress(text), wholeSuiAddressProblem(text)], [{ kind: "other" }, "Not a Sui address"], text);
  }
});

test("a wallet address that lost characters never becomes an address", () => {
  const wallet = "0x7a3f9c1e5b2d8046af13c7e9d05b6284f1a9c3e7b50d2846fa91c3e5d7b20b3d";
  assert.deepEqual(readSuiAddress(wallet), { kind: "wallet", address: wallet });
  assert.deepEqual(readSuiAddress(shortAddress(wallet)), { kind: "other" });
  assert.deepEqual(readSuiAddress(shortAddress(wallet).replace("…", "")), { kind: "missing", count: 56 }, "our own short form, copied without its dots");
  for (let left = 5; left < 64; left += 1) {
    for (const cut of [wallet.slice(0, 2 + left), `0x${wallet.slice(-left)}`]) assert.equal("address" in readSuiAddress(cut), false, cut);
  }
});

test("the SUI and USDC coin types are the normalized canonical tags", () => {
  assert.equal(SUI_COIN_TYPE, normalizeStructTag("0x2::sui::SUI"));
  assert.equal(USDC_COIN_TYPE, normalizeStructTag(USDC_COIN_TYPE));
  assert.ok(COIN_TYPE.test(SUI_COIN_TYPE) && COIN_TYPE.test(USDC_COIN_TYPE));
});
