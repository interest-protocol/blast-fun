import assert from "node:assert/strict";
import test from "node:test";

import {
  legacyCarriesPreset,
  legacyCookieLineWithoutPreset,
  parsePresetPrefs,
  presetPrefsCookieLine,
  withPresetPay,
  withPresetQuick,
  LEGACY_PRESET_COOKIE,
  PRESET_DEFAULT_PREFS,
  PRESET_PREFS_COOKIE,
  type PresetPrefs,
} from "./preset-prefs.ts";

const value = (line: string) => line.slice(PRESET_PREFS_COOKIE.length + 1, line.indexOf(";"));

test("the preset cookie round-trips encoded (document.cookie) and decoded (the server's store); junk is the default", () => {
  const prefs: PresetPrefs = { pay: "usdc", amount: "12.5", amounts: { sui: "3", usdc: "12.5" }, slippageBps: 300, percents: [33, 10, 90] };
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

test("your percents are three different whole shares, or the usual three", () => {
  const read = (percents: unknown) => parsePresetPrefs(JSON.stringify({ amount: "7", percents })).percents;
  assert.deepEqual(read([1, 99, 50]), [1, 99, 50], "in the order they were typed");
  for (const bad of [undefined, null, "25", [], [10, 20], [10, 20, 30, 40], [0, 20, 30], [10, 20, 100], [10, 20.5, 30], ["10", 20, 30], [10, 10, 30]]) {
    assert.deepEqual(read(bad), [25, 50, 75], JSON.stringify(bad));
  }
  const mine: PresetPrefs = { ...PRESET_DEFAULT_PREFS, percents: [10, 20, 30] };
  assert.deepEqual(withPresetQuick(mine, { amount: "9", pay: "sui", slippageBps: 300 }).percents, [10, 20, 30], "a new buy amount leaves them alone");
  assert.deepEqual(withPresetPay(mine, "usdc").percents, [10, 20, 30], "and so does another coin");
  assert.match(presetPrefsCookieLine(mine, true), /Max-Age=31536000/, "they are kept like any other choice");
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
  assert.deepEqual(parsePresetPrefs(undefined, home), { pay: "usdc", amount: "12.5", amounts: { sui: "3", usdc: "12.5" }, slippageBps: 300, percents: [25, 50, 75] }, "the old cookie seeds the preset");
  const own = value(presetPrefsCookieLine({ ...PRESET_DEFAULT_PREFS, amount: "7", amounts: { sui: "7", usdc: "5" } }, true));
  assert.equal(parsePresetPrefs(own, home).amount, "7", "once there is a preset cookie, Home's older one is not read");
});

test("back at the defaults the cookie goes, so the reader carries none", () => {
  assert.match(presetPrefsCookieLine(PRESET_DEFAULT_PREFS, true), new RegExp(`^${PRESET_PREFS_COOKIE.replace(/\./g, "\\.")}=; Max-Age=0`));
  assert.match(presetPrefsCookieLine({ ...PRESET_DEFAULT_PREFS, amount: "7", amounts: { sui: "7", usdc: "5" } }, false), /; Max-Age=31536000; Path=\/; SameSite=Lax$/);
});

test("the legacy cookie name matches Home's own spelling, so the move reads the cookie that exists", async () => {
  const { APP_HOME_PREFS_COOKIE } = await import("#web/components/social/app-home/app-home-model.ts");
  assert.equal(LEGACY_PRESET_COOKIE, APP_HOME_PREFS_COOKIE);
});

test("the move takes only the four fields out of Home's cookie and leaves the rest alone", () => {
  const home = JSON.stringify({ view: "grid", tab: "trending", pay: "usdc", amount: "12.5", amounts: { sui: "3", usdc: "12.5" }, slippageBps: 300, following: true });
  assert.equal(legacyCarriesPreset(home), true);
  const line = legacyCookieLineWithoutPreset(home, true)!;
  assert.deepEqual(JSON.parse(decodeURIComponent(line.slice(LEGACY_PRESET_COOKIE.length + 1, line.indexOf(";")))), { view: "grid", tab: "trending", following: true });
  assert.match(line, /; Secure$/);
});

test("a Home cookie with nothing but the preset in it is cleared, not left holding an empty object", () => {
  const line = legacyCookieLineWithoutPreset(JSON.stringify({ pay: "usdc", amount: "12.5" }), false)!;
  assert.match(line, new RegExp(`^${LEGACY_PRESET_COOKIE.replace(/\./g, "\\.")}=; Max-Age=0`));
});

test("a Home cookie with no preset in it, or none at all, is left untouched", () => {
  for (const home of [JSON.stringify({ view: "grid" }), "{}", "[]", "{", "", undefined, null]) {
    assert.equal(legacyCarriesPreset(home), false, String(home));
    assert.equal(legacyCookieLineWithoutPreset(home, true), null, String(home));
  }
});
