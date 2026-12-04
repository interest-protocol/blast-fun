"use client";

import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { useEffect, useRef } from "react";

import { adoptAccountSound, soundChangeMark } from "#web/components/blast-feel/index.ts";
import { setDevicePref } from "#web/components/blast-ui/device-prefs.ts";
import { SHELL_LAYOUT_PREFS, SHELL_PREF_FIELDS, type ShellPrefName, type ShellPrefs } from "#web/components/blast-ui/prefs.ts";
import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import { adoptShellPrefs, keepShellPrefsOnAccount, shellPrefChangeMark } from "#web/components/blast-ui/use-shell-prefs.ts";
import { writeDeviceTradePresets } from "#web/components/social/trade/trade-preset-amounts.ts";
import { saveAccountShellPref } from "./account-prefs";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { SocialSettingsResponse } from "@blast/core/web/contracts/settings.ts";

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

/**
 * Copies what a signed-in account keeps on the server onto this device, so
 * every page can act on it without a request:
 *
 *  - the **explorer** (Settings → Transactions), so transaction links follow
 *    the account;
 *  - the **shell's look and layout** (theme, hidden amounts, small balances,
 *    and on a wide window the rail, the side column and the pinned recap), so
 *    a reader's phone opens the way their desktop did. A phone stores none of
 *    the column preferences, so a folded desktop rail changes nothing there;
 *  - the **amount presets** every Buy sheet offers;
 *  - the header's sound control, when the account has
 *    chosen: the Feel layer's live flag becomes that choice, unless the reader
 *    changed it on this device while the read was in flight (`soundMark`), in
 *    which case their newer choice stands. An account that has not chosen
 *    (`sound: null`) leaves the device’s choice or default in place. A choice
 *    the reader made here is
 *    handed to the account (`keepDeviceSound`) so it follows them.
 */
export function adoptAccountSettings(
  settings: Pick<SocialSettingsResponse, "explorer" | "sound" | "shell" | "trade_presets">,
  marks: Readonly<{ sound: number; shell: number }>,
  getAccessToken: TokenSource,
  phone = isPhone(),
): void {
  setDevicePref("explorer", settings.explorer);
  const unsaved = adoptAccountSound(settings.sound, marks.sound);
  if (unsaved !== null) void keepDeviceSound(getAccessToken, unsaved);
  // A reader who changed something while the read was in flight keeps their newer choice.
  if (shellPrefChangeMark() === marks.shell) adoptShellPrefs(deviceShellPrefs(settings.shell, phone));
  writeDeviceTradePresets(settings.trade_presets);
}

/** True on a phone-sized window, where the shell has no rail, side column or pinned recap. */
function isPhone(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.(SHELL_PHONE_QUERY).matches === true;
}

/**
 * The account's preferences as this device applies them: a phone takes the
 * look alone and leaves the wide window's columns stored but unused, so a
 * desktop's folded rail changes nothing on the phone.
 */
export function deviceShellPrefs(shell: SocialSettingsResponse["shell"], phone: boolean): Partial<ShellPrefs> {
  const names = (Object.keys(SHELL_PREF_FIELDS) as ShellPrefName[]).filter(
    (name) => !phone || !SHELL_LAYOUT_PREFS.includes(name),
  );
  return Object.fromEntries(names.map((name) => [name, shell[SHELL_PREF_FIELDS[name]]]));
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
    const marks = { sound: soundChangeMark(), shell: shellPrefChangeMark() };
    // The shared settings query (OA-38): on the settings page this is the page's own read.
    void client.fetchQuery(settingsQuery(source, accountId)).then(
      (settings) => {
        if (controller.signal.aborted) return;
        adoptAccountSettings(settings, marks, source);
        markSynced(accountId);
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [accountId, client]);
  // Every later change to the shell's look or layout is kept on the account too.
  useEffect(() => {
    const source = tokens.current;
    if (!accountId || !source) return;
    return keepShellPrefsOnAccount((name, value) => {
      void saveAccountShellPref(source, name, value).then((message) => {
        if (message) console.warn(message);
      });
    });
  }, [accountId]);
}
