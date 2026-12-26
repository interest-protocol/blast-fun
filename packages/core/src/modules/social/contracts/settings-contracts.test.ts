import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  socialSettingsRequestSchema,
  socialSettingsResponseSchema,
} from "./settings.ts";
import { createSocialValidator, type SocialSchemaName } from "./validate.ts";

const published = createSocialValidator();

function parity(name: SocialSchemaName, schema: { safeParse(value: unknown): { success: boolean } }, cases: readonly unknown[]) {
  for (const value of cases) {
    assert.equal(schema.safeParse(value).success, published.validate(name, value).valid, `${name}: ${JSON.stringify(value)}`);
  }
}

const presets = { buy: ["50", "100", "500", "max"], sell: ["25", "50", "75", "max"] } as const;

/** Every stored setting, as the server that keeps them all answers. */
const stored = {
  privacy: "public", sharing_since_ms: 1, commit_too_coin_type: null, public_portfolio: false,
  explorer: "suiscan", sound: null, blast_mode_confirm_actions: false,
  shell: { theme: "dark" }, trade_presets: presets, notifications: DEFAULT_NOTIFICATION_PREFERENCES,
} as const;

/**
 * One backend serves both the dev and the production web, and a `GET` is read
 * by whatever bundle the reader's tab is running. So the answer's shape takes
 * a server that does not keep the shell preferences or the amounts yet (before
 * 0175) as well as one that does, and reads fields inside them that this
 * reader has never heard of. Absent is not `null`: `null` is an account that
 * has not set its amounts, and a device may hand its own up.
 */
test("the settings answer reads a server that does not keep the shell preferences or the amounts yet", () => {
  const older = Object.fromEntries(Object.entries(stored).filter(([key]) => key !== "shell" && key !== "trade_presets"));
  parity("settings-response", socialSettingsResponseSchema, [
    stored, older, { ...older, shell: {} }, { ...older, trade_presets: null },
    { ...stored, shell: { ...stored.shell, added_later: true } },
    { ...stored, trade_presets: { ...presets, added_later: true } },
    { ...stored, added_later: true },
    { ...stored, shell: { theme: "ultraviolet" } },
    { ...stored, trade_presets: { buy: presets.buy, sell: ["101", "50", "75", "max"] } },
    { ...stored, privacy: undefined }, { ...stored, notifications: {} },
  ]);
  const read = socialSettingsResponseSchema.parse({ ...stored, shell: { theme: "dark", added_later: true } });
  assert.deepEqual(read.shell, { theme: "dark" }, "an unknown field is left out of the value");
  assert.equal(socialSettingsResponseSchema.parse(older).shell, undefined);
  assert.equal(socialSettingsResponseSchema.parse(older).trade_presets, undefined);
  // The verdicts themselves, so loosening both sides together cannot pass as parity.
  for (const taken of [stored, older, { ...stored, shell: { ...stored.shell, added_later: true } }]) {
    assert.equal(socialSettingsResponseSchema.safeParse(taken).success, true, JSON.stringify(taken));
  }
  for (const refused of [
    { ...stored, added_later: true },
    { ...stored, shell: { theme: "ultraviolet" } },
    { ...stored, trade_presets: { buy: presets.buy, sell: ["101", "50", "75", "max"] } },
    { ...stored, notifications: {} },
  ]) {
    assert.equal(socialSettingsResponseSchema.safeParse(refused).success, false, JSON.stringify(refused));
  }
});

/** The `PUT` stays closed: a field this server does not keep is the caller's mistake, and it is told so. */
test("the settings request still refuses a field it does not keep, inside the shell and the amounts too", () => {
  parity("settings-request", socialSettingsRequestSchema, [
    {}, { shell: { theme: "dark" } }, { trade_presets: presets },
    { added_later: true },
    { shell: { theme: "dark", added_later: true } },
    { trade_presets: { ...presets, added_later: true } },
  ]);
  for (const sent of [{}, { shell: { theme: "dark" } }, { trade_presets: presets }]) {
    assert.equal(socialSettingsRequestSchema.safeParse(sent).success, true, JSON.stringify(sent));
  }
  for (const refused of [
    { added_later: true },
    { shell: { theme: "dark", added_later: true } },
    { trade_presets: { ...presets, added_later: true } },
  ]) {
    assert.equal(socialSettingsRequestSchema.safeParse(refused).success, false, JSON.stringify(refused));
  }
});
