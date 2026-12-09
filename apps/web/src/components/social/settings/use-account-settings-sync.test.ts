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

import {
  adoptAccountSettings,
  deviceShellPrefs,
  settingsMarks,
  withoutLayout,
} from "./use-account-settings-sync.ts";
import { dropQueuedShellPrefs, flushAccountShellPrefs, queueAccountShellPref, saveAccountTradePresets } from "./account-prefs.ts";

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
const ACCOUNT = "account-a";
const settled = () => new Promise((resolve) => setImmediate(resolve));
const realFetch = globalThis.fetch;

test.after(() => {
  delete (globalThis as { window?: unknown }).window;
  globalThis.fetch = realFetch;
});

test("OA-33: an account that has not chosen leaves a device with no choice on, and nothing is written anywhere", async () => {
  const { values, sent } = page();
  adoptAccountSettings(adopted("suiscan", null), marks(), token, ACCOUNT);
  await settled();
  assert.equal(soundEnabledNow(), true);
  assert.equal(values.has(FEEL_SOUND_KEY), false);
  assert.deepEqual(sent, [], "no choice to hand over");
});

test("OA-33: an account's explicit choice is adopted onto the device, and nothing is sent back", async () => {
  for (const sound of [true, false]) {
    const { values, sent } = page({ [FEEL_SOUND_KEY]: JSON.stringify(!sound) });
    adoptAccountSettings(adopted("suivision", sound), marks(), token, ACCOUNT);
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
  adoptAccountSettings(adopted("suiscan", null), marks(), token, ACCOUNT);
  await settled();
  assert.equal(soundEnabledNow(), true, "the device keeps it");
  assert.deepEqual(sent, [
    { url: "/api/social/me/settings", method: "PUT", body: { sound: true }, headers: { authorization: "Bearer tok", "content-type": "application/json" } },
  ]);
  // The next read (the Settings page, a new tab): the account kept it, and nothing is pending.
  adoptAccountSettings(adopted("suiscan", null), marks(), token, ACCOUNT);
  await settled();
  assert.equal(sent.length, 1, "handed over once");

  // A read that started before the reader's newer flip neither adopts nor hands over anything.
  const mark = marks();
  setSoundEnabled(false);
  adoptAccountSettings(adopted("suiscan", true), mark, token, ACCOUNT);
  adoptAccountSettings(adopted("suiscan", null), mark, token, ACCOUNT);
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
  adoptAccountSettings({ ...adopted("suiscan", null), shell, trade_presets: presets }, marks(), token, ACCOUNT, false);
  await settled();
  assert.equal(wide.values.get(SHELL_PREF_KEYS.theme), '"dark"');
  assert.equal(wide.values.get(SHELL_PREF_KEYS.railMini), "true");
  assert.equal(wide.values.get(SHELL_PREF_KEYS.recapPinned), "true");
  assert.equal(wide.values.get(SHELL_PREF_KEYS.hideSmallBalances), "false");
  assert.deepEqual(readTradePresets(wide.values.get(TRADE_PRESETS_KEY) ?? null), presets);
  assert.deepEqual(wide.sent, [], "the account's own values are never sent back");

  // A phone has no rail, side column or pinned recap: it remembers them and folds nothing.
  const phone = page();
  adoptAccountSettings({ ...adopted("suiscan", null), shell, trade_presets: presets }, marks(), token, ACCOUNT, true);
  await settled();
  assert.equal(phone.values.get(SHELL_PREF_KEYS.theme), '"dark"');
  assert.equal(phone.values.get(SHELL_PREF_KEYS.amountsHidden), "true");
  for (const name of ["railMini", "asideCollapsed", "recapPinned"] as const) {
    assert.equal(phone.values.get(SHELL_PREF_KEYS[name]), "true", `${name} is remembered for a wide window`);
  }
});

test("0175: a phone remembers every chosen preference and acts on the look alone", () => {
  const shell = {
    theme: "light",
    rail_mini: true,
    aside_collapsed: true,
    amounts_hidden: false,
    hide_small_balances: true,
    recap_pinned: true,
  } as const;
  const chosen = {
    theme: "light" as const,
    railMini: true,
    asideCollapsed: true,
    amountsHidden: false,
    hideSmallBalances: true,
    recapPinned: true,
  };
  assert.deepEqual(deviceShellPrefs(shell), chosen);
  // A phone stores all of it and acts on the look alone.
  assert.deepEqual(withoutLayout(chosen), { theme: "light", amountsHidden: false, hideSmallBalances: true });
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
    ACCOUNT,
    false,
  );
  await settled();
  assert.equal(values.get(SHELL_PREF_KEYS.theme), '"light"', "the reader's newer choice");
  assert.deepEqual(readTradePresets(values.get(TRADE_PRESETS_KEY) ?? null), presets);
});

test("0175: an account that has chosen nothing leaves this device exactly as it was", async () => {
  const { values, sent } = page();
  adoptAccountSettings(adopted("suiscan", null), marks(), token, ACCOUNT, false);
  await settled();
  for (const key of Object.values(SHELL_PREF_KEYS)) assert.equal(values.has(key), false, key);
  assert.equal(values.has(TRADE_PRESETS_KEY), false, "no amounts to adopt");
  assert.deepEqual(sent, []);
});

test("0175: only the preferences the account chose are adopted; the rest stay this device's", async () => {
  const { values } = page();
  adoptAccountSettings({ ...adopted("suiscan", null), shell: { theme: "dark", rail_mini: true } }, marks(), token, ACCOUNT, false);
  await settled();
  assert.equal(values.get(SHELL_PREF_KEYS.theme), '"dark"');
  assert.equal(values.get(SHELL_PREF_KEYS.railMini), "true");
  for (const name of ["asideCollapsed", "amountsHidden", "hideSmallBalances", "recapPinned"] as const) {
    assert.equal(values.has(SHELL_PREF_KEYS[name]), false, name);
  }
  assert.deepEqual(deviceShellPrefs({ theme: "dark", rail_mini: true }), { theme: "dark", railMini: true });
  assert.deepEqual(withoutLayout({ theme: "dark", railMini: true }), { theme: "dark" });
});

test("0175: an answer that may predate this device's own save in flight is not adopted", async () => {
  const { values } = page();
  const quiet = { report: () => undefined, saved: () => undefined };
  // The reader flips the theme; the save is still waiting for the ones after it.
  queueAccountShellPref("acc_1", token, "theme", "light", quiet, (async () => new Response("{}", { status: 500 })) as unknown as typeof globalThis.fetch);
  const spanning = marks();
  assert.equal(adoptAccountSettings({ ...adopted("suiscan", null), shell: { theme: "dark" } }, spanning, token, ACCOUNT, false), false, "the read is not counted as done");
  await settled();
  assert.equal(values.has(SHELL_PREF_KEYS.theme), false, "the read is older than the reader's flip");
  await flushAccountShellPrefs();
  // Once nothing is in flight, a later read is adopted as usual.
  assert.equal(adoptAccountSettings({ ...adopted("suiscan", null), shell: { theme: "dark" } }, marks(), token, ACCOUNT, false), true);
  await settled();
  assert.equal(values.get(SHELL_PREF_KEYS.theme), '"dark"');
  dropQueuedShellPrefs();
});

test("0175: an account with no amounts takes the ones this device's reader set", async () => {
  const { values, sent } = page();
  const mine = { buy: ["5", "10", "20", "max"], sell: ["10", "20", "30", "max"] } as const;
  assert.equal(writeDeviceTradePresets(mine, null), true);
  adoptAccountSettings(adopted("suiscan", null), marks(), token, ACCOUNT, false);
  await settled();
  assert.deepEqual(sent.map((one) => one.body), [{ trade_presets: { buy: [...mine.buy], sell: [...mine.sell] } }]);
  assert.deepEqual(readTradePresets(values.get(TRADE_PRESETS_KEY) ?? null), mine, "the device keeps them either way");
});

test("0175: an account with no amounts and a device that never set any sends nothing", async () => {
  const { sent } = page();
  adoptAccountSettings(adopted("suiscan", null), marks(), token, ACCOUNT, false);
  await settled();
  assert.deepEqual(sent, []);
});

test("0175: amounts copied from one account are never handed to the next one on a shared device", async () => {
  const { sent } = page();
  const theirs = { buy: ["50", "100", "500", "max"], sell: ["25", "50", "75", "max"] } as const;
  // The first account's amounts land on this device.
  adoptAccountSettings({ ...adopted("suiscan", null), trade_presets: theirs }, marks(), token, ACCOUNT, false);
  await settled();
  assert.equal(sent.length, 0);
  // Another reader signs in on the same device and has set no amounts of their own.
  adoptAccountSettings(adopted("suiscan", null), marks(), token, "account-b", false);
  await settled();
  assert.deepEqual(sent, [], "the second account is not given the first one's amounts");
});

test("305: amounts one account set on a shared device are never handed to the next account", async () => {
  const { sent } = page();
  const mine = { buy: ["5", "10", "20", "max"], sell: ["10", "20", "30", "max"] } as const;
  // Account A sets amounts; its own save never lands (the tab closed first).
  assert.equal(writeDeviceTradePresets(mine, ACCOUNT), true);
  // Account B signs in here and has set none of its own.
  adoptAccountSettings(adopted("suiscan", null), marks(), token, "account-b", false);
  await settled();
  assert.equal(sent.length, 0, "B is not given A's amounts");
  // A signs in again: they are still A's to keep.
  adoptAccountSettings(adopted("suiscan", null), marks(), token, ACCOUNT, false);
  await settled();
  assert.deepEqual(sent.map((one) => one.body), [{ trade_presets: { buy: [...mine.buy], sell: [...mine.sell] } }]);
});

test("305: amounts handed to the first account stay its own when that save fails", async () => {
  const { sent } = page();
  const mine = { buy: ["5", "10", "20", "max"], sell: ["10", "20", "30", "max"] } as const;
  // Set with no account signed in, so the first account to sign in takes them.
  assert.equal(writeDeviceTradePresets(mine, null), true);
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, method: init.method, body: JSON.parse(String(init.body)), headers: init.headers });
    return new Response("{}", { status: 500 });
  }) as unknown as typeof globalThis.fetch;
  adoptAccountSettings(adopted("suiscan", null), marks(), token, ACCOUNT, false);
  await settled();
  await settled();
  assert.equal(sent.length, 1, "A is handed them, and that save fails");
  // B signs in next on this device: the amounts are A's now, not B's.
  adoptAccountSettings(adopted("suiscan", null), marks(), token, "account-b", false);
  await settled();
  assert.equal(sent.length, 1, "B is not given A's amounts");
});

test("0175: amounts the reader saved during a read are not overwritten by its answer", async () => {
  const { values } = page();
  const mine = { buy: ["5", "10", "20", "max"], sell: ["10", "20", "30", "max"] } as const;
  const mark = marks();
  assert.equal(writeDeviceTradePresets(mine, null), true);
  adoptAccountSettings(
    { ...adopted("suiscan", null), trade_presets: { buy: ["50", "100", "500", "max"], sell: ["25", "50", "75", "max"] } },
    mark,
    token,
    ACCOUNT,
    false,
  );
  await settled();
  assert.deepEqual(readTradePresets(values.get(TRADE_PRESETS_KEY) ?? null), mine);
});

test("0175: a server that does not keep the look or the amounts yet leaves this device alone, and is sent nothing", async () => {
  const mine = { buy: ["5", "10", "20", "max"], sell: ["10", "20", "30", "max"] } as const;
  const { values, sent } = page();
  assert.equal(writeDeviceTradePresets(mine, null), true);
  setShellPref("theme", "light");
  // The answer of a backend built before 0175: both fields are missing, which is
  // not the same as an account that has chosen nothing. The read is not counted
  // as done, so this tab reads again on its next load and adopts once the server
  // keeps them — rather than never syncing at all.
  assert.equal(adoptAccountSettings({ explorer: "suiscan", sound: null }, marks(), token, ACCOUNT, false), false);
  await settled();
  assert.equal(values.get(SHELL_PREF_KEYS.theme), '"light"', "the device keeps its own look");
  assert.deepEqual(readTradePresets(values.get(TRADE_PRESETS_KEY) ?? null), mine, "and its own amounts");
  assert.deepEqual(sent, [], "there is nowhere to hand them up to");

  // And no later change is sent either: the route would refuse a field it does not
  // keep, which would cost the reader a toast and one of their few change slots.
  assert.equal(await saveAccountTradePresets(token, mine), null, "no toast");
  queueAccountShellPref("acct", token, "theme", "dark", { report: () => undefined, saved: () => undefined });
  assert.equal(await flushAccountShellPrefs(), null);
  await settled();
  assert.deepEqual(sent, [], "nothing is sent while the server does not keep them");

  // Once an answer carries them, saving works again. The answer carries amounts of
  // its own, so the only request is the save made here.
  const theirs = { buy: ["50", "100", "500", "max"], sell: ["25", "50", "75", "max"] } as const;
  assert.equal(adoptAccountSettings({ ...adopted("suiscan", null), trade_presets: theirs }, marks(), token, ACCOUNT, false), true);
  await settled();
  assert.deepEqual(sent, [], "adopting the account's own amounts sends nothing");
  assert.equal(await saveAccountTradePresets(token, mine), null);
  await settled();
  assert.equal(sent.length, 1, "the amounts are handed up now");
});

test("0175: a change made before the first read is dropped once that read says the server does not keep it", async () => {
  const mine = { buy: ["5", "10", "20", "max"], sell: ["10", "20", "30", "max"] } as const;
  const { values, sent } = page();
  assert.equal(writeDeviceTradePresets(mine, null), true);
  setShellPref("theme", "light");
  // The reader changes the theme before this tab has read the settings once: the
  // device applies it at once, and the account save waits for the ones after it.
  setShellPref("theme", "dark");
  queueAccountShellPref("acct", token, "theme", "dark", { report: () => undefined, saved: () => undefined });
  // The first answer lands while it waits, and it is a server built before 0175.
  assert.equal(adoptAccountSettings({ explorer: "suiscan", sound: null }, marks(), token, ACCOUNT, false), false);
  // The waiting change is read again at the moment of sending, so it never leaves.
  assert.equal(await flushAccountShellPrefs(), null);
  await settled();
  assert.deepEqual(sent, [], "a change that was already waiting is not sent either");
  assert.equal(values.get(SHELL_PREF_KEYS.theme), '"dark"', "the device keeps the change it applied");
});

test("0175: a change waiting when the read lands is not what finally reaches the account", async () => {
  const { values, sent } = page();
  setShellPref("theme", "light");
  // The reader folds the rail before this tab has read the settings once, so the
  // save is waiting for the ones after it.
  setShellPref("theme", "dark");
  queueAccountShellPref("acct", token, "theme", "dark", { report: () => undefined, saved: () => undefined });
  // The first answer lands and says the server does not keep the look yet. Nothing
  // is flushed: the waiting save simply stops being a save.
  assert.equal(adoptAccountSettings({ explorer: "suiscan", sound: null }, marks(), token, ACCOUNT, false), false);
  // The reader changes their mind while the server still does not keep it. This
  // device applies the newer choice and queues it nowhere.
  setShellPref("theme", "light");
  queueAccountShellPref("acct", token, "theme", "light", { report: () => undefined, saved: () => undefined });
  // Now the server keeps the look. The older value must not be what leaves.
  assert.equal(adoptAccountSettings(adopted("suiscan", null), marks(), token, ACCOUNT, false), true);
  assert.equal(await flushAccountShellPrefs(), null);
  await settled();
  assert.deepEqual(
    sent.filter((request) => "shell" in (request.body as Record<string, unknown>)),
    [],
    "the stale choice is never sent",
  );
  assert.equal(values.get(SHELL_PREF_KEYS.theme), '"light"', "and the device keeps the newer one");
});
