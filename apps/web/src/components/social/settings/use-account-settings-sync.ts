"use client";

import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { useEffect, useRef } from "react";

import { adoptAccountSound, soundChangeMark } from "#web/components/blast-feel/index.ts";
import { setDevicePref } from "#web/components/blast-ui/device-prefs.ts";
import { SHELL_LAYOUT_PREFS, SHELL_PREF_FIELDS, type ShellPrefName, type ShellPrefs } from "#web/components/blast-ui/prefs.ts";
import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import { adoptShellPrefs, keepShellPrefsOnAccount, shellPrefChangeMark } from "#web/components/blast-ui/use-shell-prefs.ts";
import {
  adoptTradePresets,
  claimTradePresets,
  tradePresetsChangeMark,
  tradePresetsNow,
  tradePresetsPending,
} from "#web/components/social/trade/trade-preset-amounts.ts";
import {
  accountPrefSaveMark,
  dropQueuedShellPrefs,
  flushAccountShellPrefs,
  noteSettingsKept,
  queueAccountShellPref,
  saveAccountTradePresets,
} from "./account-prefs";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { ShellChoices, SocialSettingsResponse } from "@blast/core/web/contracts/settings.ts";

import { settingsQuery } from "../queries";
import type { TokenSource } from "#web/components/social/social-api.ts";
import { keepDeviceSound } from "./use-sound-switch";

const SYNCED_KEY = "blast.settingsSynced";
/**
 * Bumped when the sync starts doing something new (2: R3-12's sound; 3: an
 * account with no sound choice is handed this device's; 4: 0175's shell
 * preferences and amount presets), so a tab already synced reads once more.
 */
const SYNC_VERSION = "4";

function syncedAccount(): string | null {
  return readBrowserStorage("session", SYNCED_KEY);
}

function markSynced(accountId: string): void {
  writeBrowserStorage("session", SYNCED_KEY, `${accountId}:${SYNC_VERSION}`);
}

/** Where this device stood when a read began: a newer choice here wins over the answer. */
export type SettingsMarks = Readonly<{
  sound: number;
  shell: number;
  presets: number;
  /** This device's saves then: a read that spans one of them may predate it. */
  saves: Readonly<{ settled: number; pending: boolean }>;
}>;

/** What this device stands on now, for a read about to begin. */
export function settingsMarks(): SettingsMarks {
  return {
    sound: soundChangeMark(),
    shell: shellPrefChangeMark(),
    presets: tradePresetsChangeMark(),
    saves: accountPrefSaveMark(),
  };
}

/**
 * Copies what a signed-in account keeps on the server onto this device, so
 * every page can act on it without a request:
 *
 *  - the **explorer** (Settings → Transactions), so transaction links follow
 *    the account;
 *  - the **shell's look and layout** the account has chosen (theme, hidden
 *    amounts, small balances, and on a wide window the rail, the side column
 *    and the pinned recap), so a reader's phone opens the way their desktop
 *    did. A preference the account has never chosen is absent from the answer
 *    and this device keeps its own, which is how a narrow desktop keeps its
 *    folded rail. A phone stores the column preferences — so the same device
 *    opens that way when it next opens wide — and applies none of them, so a
 *    folded desktop rail changes nothing on the phone;
 *  - the **amount presets** every Buy sheet offers, once the account has set
 *    them (`null` until then). An account that has set none takes this
 *    device's, if its own reader set them here and no account has them yet
 *    (`tradePresetsPending`), exactly as the sound choice is handed up;
 *  - the header's sound control, when the account has
 *    chosen: the Feel layer's live flag becomes that choice, unless the reader
 *    changed it on this device while the read was in flight (`marks.sound`), in
 *    which case their newer choice stands. An account that has not chosen
 *    (`sound: null`) leaves the device’s choice or default in place. A choice
 *    the reader made here is
 *    handed to the account (`keepDeviceSound`) so it follows them.
 *
 * Nothing is adopted while a change of this device's is still on its way to
 * the account, or settled while the read was in flight (`accountPrefSaveMark`):
 * the answer in hand may predate it. The read then counts as not done, and the
 * tab reads again on its next load.
 */
export function adoptAccountSettings(
  settings: Pick<SocialSettingsResponse, "explorer" | "sound" | "shell" | "trade_presets">,
  marks: SettingsMarks,
  getAccessToken: TokenSource,
  accountId: string,
  phone = isPhone(),
): boolean {
  setDevicePref("explorer", settings.explorer);
  noteSettingsKept(settings);
  const unsaved = adoptAccountSound(settings.sound, marks.sound);
  if (unsaved !== null) void keepDeviceSound(getAccessToken, unsaved);
  // A save of this device's that began before this answer, or is still on its
  // way, may not be in it: the reader's own choice stands and this answer is
  // left alone, so the read is not counted as done either.
  const now = accountPrefSaveMark();
  if (marks.saves.pending || now.pending || now.settled !== marks.saves.settled) return false;
  // A field the answer leaves out altogether is a server that does not keep it
  // yet: there is nothing to adopt and nowhere to hand this device's choice, so
  // the device keeps its own and this read does not count as done. The tab reads
  // again on its next load, and adopts as soon as the server keeps them.
  if (settings.shell === undefined || settings.trade_presets === undefined) return false;
  // A reader who changed something while the read was in flight keeps their newer choice.
  if (shellPrefChangeMark() === marks.shell) {
    const chosen = deviceShellPrefs(settings.shell);
    adoptShellPrefs(chosen, phone ? withoutLayout(chosen) : chosen);
  }
  if (tradePresetsChangeMark() === marks.presets) {
    const own = settings.trade_presets ? null : ownTradePresets(accountId);
    if (settings.trade_presets) adoptTradePresets(settings.trade_presets);
    // An account with no amounts takes this device's, if its own reader set them here (as sound does).
    else if (own) {
      // They are this account's now, so a failed or skipped save never leaves them open to the next one.
      claimTradePresets(accountId);
      void saveAccountTradePresets(getAccessToken, own);
    }
  }
  return true;
}

/**
 * The amounts this device's reader set here themself and no account yet keeps,
 * or null. Amounts copied from an account that signed in on this device before
 * are not this reader's to hand up (a shared device).
 */
function ownTradePresets(accountId: string) {
  // The amounts in use, not the stored row: a browser that refused to keep the
  // new ones still shows them, and those are the reader's.
  return tradePresetsPending(accountId) ? tradePresetsNow() : null;
}

/** True on a phone-sized window, where the shell has no rail, side column or pinned recap. */
function isPhone(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.(SHELL_PHONE_QUERY).matches === true;
}

/**
 * The preferences the account has chosen, in this device's own names. An answer
 * that leaves `shell` out altogether is a server that does not keep it yet, and
 * never reaches here: the caller keeps the device's own preferences instead.
 */
export function deviceShellPrefs(shell: ShellChoices): Partial<ShellPrefs> {
  const names = (Object.keys(SHELL_PREF_FIELDS) as ShellPrefName[]).filter(
    (name) => shell[SHELL_PREF_FIELDS[name]] !== undefined,
  );
  return Object.fromEntries(names.map((name) => [name, shell[SHELL_PREF_FIELDS[name]]]));
}

/**
 * The same preferences without the ones a phone has nowhere to put: a phone
 * remembers the wide window's rail, side column and pinned recap — so the same
 * device opens that way when it next opens wide — and folds nothing now.
 */
export function withoutLayout(prefs: Partial<ShellPrefs>): Partial<ShellPrefs> {
  return Object.fromEntries(
    (Object.keys(prefs) as ShellPrefName[])
      .filter((name) => !SHELL_LAYOUT_PREFS.includes(name))
      .map((name) => [name, prefs[name]]),
  );
}

/**
 * One `GET /api/social/me/settings` per account per tab session, copied onto
 * the device (`adoptAccountSettings`); the settings page refreshes it on
 * every read. A visitor's choices stay on the device.
 */
export function useAccountSettingsSync(accountId: string | null, getAccessToken: TokenSource | undefined): void {
  const client = useAppQueryClient();
  const tokens = useRef(getAccessToken);
  useEffect(() => {
    tokens.current = getAccessToken;
  }, [getAccessToken]);
  useEffect(() => {
    const source = tokens.current;
    if (!accountId || !source || syncedAccount() === `${accountId}:${SYNC_VERSION}`) return;
    const controller = new AbortController();
    const marks = settingsMarks();
    // The shared settings query (OA-38): on the settings page this is the page's own read.
    void client.fetchQuery(settingsQuery(source, accountId)).then(
      (settings) => {
        if (controller.signal.aborted) return;
        // A read this device's own save overtook is not this account's state yet: read again later.
        if (adoptAccountSettings(settings, marks, source, accountId)) markSynced(accountId);
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [accountId, client]);
  // Every later change to the shell's look or layout is kept on the account too.
  useEffect(() => {
    const source = tokens.current;
    if (!accountId || !source) return;
    const watcher = {
      report: (message: string) => console.warn(message),
      // The answer is the account's settings now, so the shared read takes it instead of re-reading.
      saved: (settings: SocialSettingsResponse) =>
        void client.setQueriesData({ queryKey: queryKeys.me.settings(accountId) }, settings),
    };
    const stop = keepShellPrefsOnAccount((name, value) =>
      queueAccountShellPref(accountId, source, name, value, watcher),
    );
    // A reader who folds a column and leaves still has it saved: the request outlives the page.
    const leaving = () => void flushAccountShellPrefs(true);
    const hiding = () => {
      if (document.visibilityState === "hidden") leaving();
    };
    window.addEventListener("pagehide", leaving);
    // A phone often ends a page without `pagehide`.
    document.addEventListener("visibilitychange", hiding);
    return () => {
      stop();
      window.removeEventListener("pagehide", leaving);
      document.removeEventListener("visibilitychange", hiding);
      // This runs when the account changes, so a change still waiting is dropped rather
      // than sent: it was the account signing out that made it, and this device keeps it.
      // A page that really goes away has already flushed, on `pagehide` or on hiding.
      dropQueuedShellPrefs();
    };
  }, [accountId, client]);
}
