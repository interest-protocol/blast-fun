import assert from "node:assert/strict";
import test from "node:test";

import { NOTIFICATION_PREFERENCE_KEYS } from "@blast/core/modules/social/contracts/settings.ts";
import {
  socialSettingsRequestSchema,
  TRADE_PRESET_PATTERNS,
  TRADE_PRESET_SIDES,
  tradePresetProblem,
} from "@blast/core/modules/social/contracts/settings.ts";

test("notification changes accept supported switches and reject every unknown JSON key", () => {
  for (const key of NOTIFICATION_PREFERENCE_KEYS) {
    for (const value of [true, false]) {
      assert.deepEqual(socialSettingsRequestSchema.parse({ notifications: { [key]: value } }), {
        notifications: { [key]: value },
      });
    }
  }
  for (const key of ["extra", "__proto__", "constructor"]) {
    const value = { notifications: { [key]: true } };
    assert.equal(socialSettingsRequestSchema.safeParse(value).success, false, key);
  }
  assert.equal(socialSettingsRequestSchema.safeParse({ notifications: { [NOTIFICATION_PREFERENCE_KEYS[0]]: "true" } }).success, false);
});

test("shell preferences take any subset and refuse anything but the three themes", () => {
  assert.deepEqual(socialSettingsRequestSchema.parse({ shell: { theme: "dark" } }), { shell: { theme: "dark" } });
  assert.deepEqual(socialSettingsRequestSchema.parse({ shell: {} }), { shell: {} });
  assert.deepEqual(socialSettingsRequestSchema.parse({ shell: { rail_mini: true, amounts_hidden: false } }), {
    shell: { rail_mini: true, amounts_hidden: false },
  });
  for (const shell of [{ theme: "midnight" }, { theme: null }, { rail_mini: "yes" }, { railMini: true }, JSON.parse('{"__proto__": {"theme": "dark"}}') as object]) {
    assert.equal(socialSettingsRequestSchema.safeParse({ shell }).success, false, JSON.stringify(shell));
  }
});

test("trade presets keep the editor's rules: four amounts a side, two decimals, max, sells up to 100", () => {
  const presets = { buy: ["25", "50.5", "1000", "max"], sell: ["1", "12.25", "100", "max"] };
  assert.deepEqual(socialSettingsRequestSchema.parse({ trade_presets: presets }), { trade_presets: presets });
  const refused = [
    { buy: ["50", "100", "500"], sell: ["25", "50", "75", "max"] },
    { buy: ["50", "100", "500", "max", "1"], sell: ["25", "50", "75", "max"] },
    { buy: ["0", "100", "500", "max"], sell: ["25", "50", "75", "max"] },
    { buy: ["1.234", "100", "500", "max"], sell: ["25", "50", "75", "max"] },
    { buy: ["1e3", "100", "500", "max"], sell: ["25", "50", "75", "max"] },
    { buy: ["1234567890", "100", "500", "max"], sell: ["25", "50", "75", "max"] },
    { buy: ["50", "100", "500", "max"], sell: ["100.01", "50", "75", "max"] },
    { buy: ["50", "100", "500", "max"], sell: ["-1", "50", "75", "max"] },
    { buy: ["50", "100", "500", "max"] },
    { buy: [50, 100, 500, "max"], sell: ["25", "50", "75", "max"] },
  ];
  for (const trade_presets of refused) {
    assert.equal(socialSettingsRequestSchema.safeParse({ trade_presets }).success, false, JSON.stringify(trade_presets));
  }
});

/** The pattern the JSON Schema carries refuses exactly what the editor's rule refuses. */
test("0175: the preset pattern and the preset rule agree on every shape", () => {
  const values = [
    "max", "0", "0.0", "0.00", "0.5", ".5", "1", "25", "50", "99.99", "100", "100.00", "100.5", "101",
    "500", "999999999", "1000000000", "25.555", "", "abc", "1e3", "-5", "50 ", "Max",
    "050", "099", "0100", "007.5", "00", "0000000000050",
  ];
  for (const side of TRADE_PRESET_SIDES) {
    for (const value of values) {
      assert.equal(
        TRADE_PRESET_PATTERNS[side].test(value),
        tradePresetProblem(side, value) === null,
        `${side} ${JSON.stringify(value)}`,
      );
    }
  }
});
