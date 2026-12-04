import assert from "node:assert/strict";
import test from "node:test";

import {
  FEEL_SOUND_KEY,
  resetSoundEnabledCache,
  setSoundEnabled,
  soundChangeMark,
  soundEnabledNow,
} from "#web/components/blast-feel/feel-sound-pref.ts";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "@blast/core/modules/social/contracts/settings.ts";
import { SHELL_PREF_KEYS } from "#web/components/blast-ui/prefs.ts";
import { setShellPref } from "#web/components/blast-ui/use-shell-prefs.ts";
import {
  readTradePresets,
  TRADE_PRESETS_KEY,
  writeDeviceTradePresets,
} from "#web/components/social/trade/trade-preset-amounts.ts";

import { adoptAccountSettings, deviceShellPrefs, settingsMarks } from "./use-account-settings-sync.ts";
import { flushAccountShellPrefs, queueAccountShellPref } from "./account-prefs.ts";

/**
 * OA-33 (amending OA-25 Q3a) at the point a signed-in session reads its
 * account's settings: an account that has never chosen (`sound: null`) keeps the
 * device’s choice or default; an explicit choice is adopted; and the choice the reader
 * made on this device is handed to an account that has none — once, with
 * only `{ sound }` in the body and the session's own credentials (OA-16).
 */

type Sent = Readonly<{ url: string; method: string | undefined; body: unknown; headers: unknown }>;

function page(stored: Readonly<Record<string, string>> = {}) {
  const values = new Map(Object.entries(stored));
  (globalThis as { window?: unknown }).window = {
    localStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
    Event: class {
      readonly type: string;
      constructor(type: string) {
        this.type = type;
      }
    },
  };
  resetSoundEnabledCache();
  const sent: Sent[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const body: unknown = init.body === undefined ? undefined : JSON.parse(String(init.body));
    sent.push({ url, method: init.method, body, headers: init.headers });
    return new Response(JSON.stringify({ ...ANSWER, ...(body as object) }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  return { values, sent };
}

/** The fields the sync reads, from an account that has chosen nothing but its explorer. */
function adopted(explorer: "suiscan" | "suivision", sound: boolean | null) {
  return { explorer, sound, shell: {}, trade_presets: null } as const;
}

/** Where this device stood when a read began: a newer choice here wins over the answer. */
function marks(sound = soundChangeMark()) {
  return { ...settingsMarks(), sound };
}

const ANSWER = {
  privacy: "public",
  sharing_since_ms: 1,
  commit_too_coin_type: null, blast_mode_confirm_actions: false,
  public_portfolio: false,
  explorer: "suiscan",
  sound: null,
  shell: {},
  trade_presets: null,
  notifications: DEFAULT_NOTIFICATION_PREFERENCES,
} as const;

const token = async () => "tok";
const settled = () => new Promise((resolve) => setImmediate(resolve));
const realFetch = globalThis.fetch;

test.after(() => {
  delete (globalThis as { window?: unknown }).window;
  globalThis.fetch = realFetch;
});

test("OA-33: an account that has not chosen leaves a device with no choice on, and nothing is written anywhere", async () => {
  const { values, sent } = page();
  adoptAccountSettings(adopted("suiscan", null), marks(), token);
  await settled();
  assert.equal(soundEnabledNow(), true);
  assert.equal(values.has(FEEL_SOUND_KEY), false);
  assert.deepEqual(sent, [], "no choice to hand over");
});

test("OA-33: an account's explicit choice is adopted onto the device, and nothing is sent back", async () => {
  for (const sound of [true, false]) {
    const { values, sent } = page({ [FEEL_SOUND_KEY]: JSON.stringify(!sound) });
    adoptAccountSettings(adopted("suivision", sound), marks(), token);
    await settled();
    assert.equal(soundEnabledNow(), sound);
    assert.equal(values.get(FEEL_SOUND_KEY), JSON.stringify(sound));
    assert.deepEqual(sent, []);
  }
});

test("OA-33: the reader's own choice here is handed to an account with none — once — and a late read never undoes a newer flip", async () => {
  const { sent } = page();
  // A visitor turns sound on, then signs in to an account that never chose.
  setSoundEnabled(true);
  adoptAccountSettings(adopted("suiscan", null), marks(), token);
  await settled();
  assert.equal(soundEnabledNow(), true, "the device keeps it");
  assert.deepEqual(sent, [
    { url: "/api/social/me/settings", method: "PUT", body: { sound: true }, headers: { authorization: "Bearer tok", "content-type": "application/json" } },
  ]);
  // The next read (the Settings page, a new tab): the account kept it, and nothing is pending.
  adoptAccountSettings(adopted("suiscan", null), marks(), token);
  await settled();
  assert.equal(sent.length, 1, "handed over once");

  // A read that started before the reader's newer flip neither adopts nor hands over anything.
  const mark = marks();
  setSoundEnabled(false);
  adoptAccountSettings(adopted("suiscan", true), mark, token);
  adoptAccountSettings(adopted("suiscan", null), mark, token);
  await settled();
  assert.equal(soundEnabledNow(), false);
  assert.equal(sent.length, 1);
});

/** 0175: the look and the amounts follow the account onto this device. */
test("0175: the account's look and amounts are adopted, and the columns stay on the wide window", async () => {
  const shell = {
    theme: "dark",
    rail_mini: true,
    aside_collapsed: true,
    amounts_hidden: true,
    hide_small_balances: false,
    recap_pinned: true,
  } as const;
  const presets = { buy: ["10", "25", "1000", "max"], sell: ["10", "20", "30", "max"] } as const;
  const wide = page();
  adoptAccountSettings({ ...adopted("suiscan", null), shell, trade_presets: presets }, marks(), token, false);
  await settled();
  assert.equal(wide.values.get(SHELL_PREF_KEYS.theme), '"dark"');
  assert.equal(wide.values.get(SHELL_PREF_KEYS.railMini), "true");
  assert.equal(wide.values.get(SHELL_PREF_KEYS.recapPinned), "true");
  assert.equal(wide.values.get(SHELL_PREF_KEYS.hideSmallBalances), "false");
  assert.deepEqual(readTradePresets(wide.values.get(TRADE_PRESETS_KEY) ?? null), presets);
  assert.deepEqual(wide.sent, [], "the account's own values are never sent back");

  // A phone has no rail, side column or pinned recap: a folded desktop changes nothing there.
  const phone = page();
  adoptAccountSettings({ ...adopted("suiscan", null), shell, trade_presets: presets }, marks(), token, true);
  await settled();
  assert.equal(phone.values.get(SHELL_PREF_KEYS.theme), '"dark"');
  assert.equal(phone.values.get(SHELL_PREF_KEYS.amountsHidden), "true");
  for (const name of ["railMini", "asideCollapsed", "recapPinned"] as const) {
    assert.equal(phone.values.has(SHELL_PREF_KEYS[name]), false, name);
  }
});

test("0175: a phone takes the look alone, and the wide window takes every preference", () => {
  const shell = {
    theme: "light",
    rail_mini: true,
    aside_collapsed: true,
    amounts_hidden: false,
    hide_small_balances: true,
    recap_pinned: true,
  } as const;
  assert.deepEqual(deviceShellPrefs(shell, false), {
    theme: "light",
    railMini: true,
    asideCollapsed: true,
    amountsHidden: false,
    hideSmallBalances: true,
    recapPinned: true,
  });
  assert.deepEqual(deviceShellPrefs(shell, true), {
    theme: "light",
    amountsHidden: false,
    hideSmallBalances: true,
  });
});

test("0175: a theme chosen while the read was in flight stands, and the amounts still arrive", async () => {
  const { values } = page();
  const mark = marks();
  setShellPref("theme", "light");
  const presets = { buy: ["5", "10", "20", "max"], sell: ["25", "50", "75", "max"] } as const;
  adoptAccountSettings(
    { ...adopted("suiscan", null), shell: { theme: "dark" }, trade_presets: presets },
    mark,
    token,
    false,
  );
  await settled();
  assert.equal(values.get(SHELL_PREF_KEYS.theme), '"light"', "the reader's newer choice");
  assert.deepEqual(readTradePresets(values.get(TRADE_PRESETS_KEY) ?? null), presets);
});

test("0175: an account that has chosen nothing leaves this device exactly as it was", async () => {
  const { values, sent } = page();
  adoptAccountSettings(adopted("suiscan", null), marks(), token, false);
  await settled();
  for (const key of Object.values(SHELL_PREF_KEYS)) assert.equal(values.has(key), false, key);
  assert.equal(values.has(TRADE_PRESETS_KEY), false, "no amounts to adopt");
  assert.deepEqual(sent, []);
});

test("0175: only the preferences the account chose are adopted; the rest stay this device's", async () => {
  const { values } = page();
  adoptAccountSettings({ ...adopted("suiscan", null), shell: { theme: "dark", rail_mini: true } }, marks(), token, false);
  await settled();
  assert.equal(values.get(SHELL_PREF_KEYS.theme), '"dark"');
  assert.equal(values.get(SHELL_PREF_KEYS.railMini), "true");
  for (const name of ["asideCollapsed", "amountsHidden", "hideSmallBalances", "recapPinned"] as const) {
    assert.equal(values.has(SHELL_PREF_KEYS[name]), false, name);
  }
  assert.deepEqual(deviceShellPrefs({ theme: "dark", rail_mini: true }, false), { theme: "dark", railMini: true });
  assert.deepEqual(deviceShellPrefs({ theme: "dark", rail_mini: true }, true), { theme: "dark" });
});

test("0175: an answer that may predate this device's own save in flight is not adopted", async () => {
  const { values } = page();
  const quiet = { report: () => undefined, saved: () => undefined };
  // The reader flips the theme; the save is still waiting for the ones after it.
  queueAccountShellPref(token, "theme", "light", quiet, (async () => new Response("{}", { status: 500 })) as unknown as typeof globalThis.fetch);
  adoptAccountSettings({ ...adopted("suiscan", null), shell: { theme: "dark" } }, marks(), token, false);
  await settled();
  assert.equal(values.has(SHELL_PREF_KEYS.theme), false, "the read is older than the reader's flip");
  await flushAccountShellPrefs();
  // Once nothing is in flight, a later read is adopted as usual.
  adoptAccountSettings({ ...adopted("suiscan", null), shell: { theme: "dark" } }, marks(), token, false);
  await settled();
  assert.equal(values.get(SHELL_PREF_KEYS.theme), '"dark"');
});

test("0175: amounts the reader saved during a read are not overwritten by its answer", async () => {
  const { values } = page();
  const mine = { buy: ["5", "10", "20", "max"], sell: ["10", "20", "30", "max"] } as const;
  const mark = marks();
  assert.equal(writeDeviceTradePresets(mine), true);
  adoptAccountSettings(
    { ...adopted("suiscan", null), trade_presets: { buy: ["50", "100", "500", "max"], sell: ["25", "50", "75", "max"] } },
    mark,
    token,
    false,
  );
  await settled();
  assert.deepEqual(readTradePresets(values.get(TRADE_PRESETS_KEY) ?? null), mine);
});
