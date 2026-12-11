import assert from "node:assert/strict";
import test from "node:test";

import {
  parsePresetPrefs,
  presetPrefsCookieLine,
  withPresetPay,
  withPresetQuick,
  PRESET_DEFAULT_PREFS,
  PRESET_PREFS_COOKIE,
  type PresetPrefs,
} from "./preset-prefs.ts";

const value = (line: string) => line.slice(PRESET_PREFS_COOKIE.length + 1, line.indexOf(";"));

test("the preset cookie round-trips encoded (document.cookie) and decoded (the server's store); junk is the default", () => {
  const prefs: PresetPrefs = { pay: "usdc", amount: "12.5", amounts: { sui: "3", usdc: "12.5" }, slippageBps: 300 };
  const line = presetPrefsCookieLine(prefs, true);
  assert.match(line, new RegExp(`^${PRESET_PREFS_COOKIE.replace(/\./g, "\\.")}=`));
  assert.match(line, /; Secure$/);
  const encoded = value(line);
  assert.deepEqual(parsePresetPrefs(encoded), prefs);
  assert.deepEqual(parsePresetPrefs(decodeURIComponent(encoded)), prefs);
  for (const bad of [undefined, "", "{", "%7B", "[]", "null"]) assert.deepEqual(parsePresetPrefs(bad), PRESET_DEFAULT_PREFS, String(bad));
});

test("a hand-edited cookie cannot set an amount a buy would reject, or more slippage than a quote takes", () => {
  assert.equal(parsePresetPrefs(JSON.stringify({ pay: "usdc", amount: "0" })).amount, "5", "an invalid amount falls back to the pay coin's default");
  assert.equal(parsePresetPrefs(JSON.stringify({ slippageBps: 7 })).slippageBps, 100, "a slippage off the menu reads as the default");
  assert.equal(parsePresetPrefs(JSON.stringify({ slippageBps: 1_000 })).slippageBps, 500, "an old 10% choice keeps the top, 5%: quotes take no more");
  assert.equal(parsePresetPrefs(JSON.stringify({ pay: "doge" })).pay, "sui", "a coin we do not pay in reads as SUI");
  assert.deepEqual(parsePresetPrefs(JSON.stringify({ amounts: { sui: "0", usdc: "x" } })).amounts, { sui: "2", usdc: "5" });
});

test("each pay coin keeps its own amount; switching coin brings it back", () => {
  const sui = withPresetQuick(PRESET_DEFAULT_PREFS, { amount: "25", pay: "sui", slippageBps: 100 });
  const usdc = withPresetQuick(withPresetPay(sui, "usdc"), { amount: "50", pay: "usdc", slippageBps: 100 });
  assert.deepEqual(usdc.amounts, { sui: "25", usdc: "50" });
  assert.deepEqual([withPresetPay(usdc, "sui").pay, withPresetPay(usdc, "sui").amount], ["sui", "25"]);
  assert.equal(withPresetPay(PRESET_DEFAULT_PREFS, "usdc").amount, "5", "a coin never set pays its default");
  const read = parsePresetPrefs(JSON.stringify({ pay: "usdc", amount: "50", amounts: { sui: "25", usdc: "9" } }));
  assert.deepEqual(read.amounts, { sui: "25", usdc: "50" }, "the pay coin's amount wins over a stale copy");
});

test("a reader who set their preset before it left Home's cookie keeps it, and Home never speaks for it again", () => {
  const home = JSON.stringify({ view: "grid", tab: "trending", pay: "usdc", amount: "12.5", amounts: { sui: "3", usdc: "12.5" }, slippageBps: 300 });
  assert.deepEqual(parsePresetPrefs(undefined, home), { pay: "usdc", amount: "12.5", amounts: { sui: "3", usdc: "12.5" }, slippageBps: 300 }, "the old cookie seeds the preset");
  const own = value(presetPrefsCookieLine({ ...PRESET_DEFAULT_PREFS, amount: "7", amounts: { sui: "7", usdc: "5" } }, true));
  assert.equal(parsePresetPrefs(own, home).amount, "7", "once there is a preset cookie, Home's older one is not read");
});

test("back at the defaults the cookie goes, so the reader carries none", () => {
  assert.match(presetPrefsCookieLine(PRESET_DEFAULT_PREFS, true), new RegExp(`^${PRESET_PREFS_COOKIE.replace(/\./g, "\\.")}=; Max-Age=0`));
  assert.match(presetPrefsCookieLine({ ...PRESET_DEFAULT_PREFS, amount: "7", amounts: { sui: "7", usdc: "5" } }, false), /; Max-Age=31536000; Path=\/; SameSite=Lax$/);
});
