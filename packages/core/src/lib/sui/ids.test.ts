import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";

import { normalizeStructTag } from "@mysten/sui/utils";

import { shortAddress } from "../format.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "./coin-types.ts";
import { COIN_TYPE, COIN_TYPE_WITH_GENERICS, SUI_OBJECT_ID_PATTERN, isSystemAddress, isWholeSuiAddressInput, NOT_AN_ADDRESS, payeeProblem, wholeSuiAddressProblem } from "./ids.ts";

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

test("a wallet that lost characters is never an address, and says how many are missing", () => {
  const wallet = "0x7a3f9c1e5b2d8046af13c7e9d05b6284f1a9c3e7b50d2846fa91c3e5d7b20b3d";
  for (const whole of [wallet, ` 0x${HEX.toUpperCase()} `, `0x${"2".padStart(64, "0")}`]) assert.equal(wholeSuiAddressProblem(whole), null, whole);
  for (let left = 1; left < 63; left += 1) {
    for (const cut of [wallet.slice(0, 2 + left), `0x${wallet.slice(-left)}`]) assert.equal(wholeSuiAddressProblem(cut), `${64 - left} characters missing`, cut);
  }
  assert.equal(wholeSuiAddressProblem(wallet.slice(0, -1)), "1 character missing. Copy the full address again");
  assert.equal(wholeSuiAddressProblem(shortAddress(wallet).replace("…", "")), "56 characters missing", "our own short form, copied without its dots");
  assert.equal(wholeSuiAddressProblem(wallet.slice(2)), "Add 0x in front");
  for (const short of [shortAddress(wallet), "0x7a3f...0b3d", "0x7a3f..0b3d"]) assert.equal(wholeSuiAddressProblem(short), "Paste the full address, not the short one");
  for (const text of [`${wallet}0`, "0xzz", "0x", "", "kai.sui"]) assert.equal(wholeSuiAddressProblem(text), NOT_AN_ADDRESS, text);
});

test("nobody can be paid at 0x0", () => {
  assert.deepEqual([`0x${"0".repeat(64)}`, "0x0", `0x${HEX}`].map(payeeProblem), ["Not a wallet", "63 characters missing", null]);
});

test("the SUI and USDC coin types are the normalized canonical tags", () => {
  assert.equal(SUI_COIN_TYPE, normalizeStructTag("0x2::sui::SUI"));
  assert.equal(USDC_COIN_TYPE, normalizeStructTag(USDC_COIN_TYPE));
  assert.ok(COIN_TYPE.test(SUI_COIN_TYPE) && COIN_TYPE.test(USDC_COIN_TYPE));
});

test("isSystemAddress knows Sui's own addresses short or in full, and no wallet", () => {
  const full = (digits: string) => `0x${digits.padStart(64, "0")}`;
  for (const value of ["0x0", "0x2", "0x403", "0xdee9", full("0"), full("2"), full("6"), full("DEE9")]) assert.ok(isSystemAddress(value), value);
  for (const value of [`0x${HEX}`, full("1dee9"), "0x7a3f0b3d", "", "0x", "2", `${full("2")}0`]) assert.equal(isSystemAddress(value), false, value);
});
