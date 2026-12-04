"use client";

import { diagnosticMessage, type ErrorDiagnostic } from "#web/lib/errors.ts";
import {
  SHELL_PREF_FIELDS,
  type ShellPrefName,
  type ShellPrefs,
} from "#web/components/blast-ui/prefs.ts";
import type { ShellChoices, TradePresets } from "@blast/core/web/contracts/settings.ts";

import type { ApiResult, TokenSource } from "#web/components/social/social-api.ts";
import { saveSettings } from "./settings-client";

/**
 * The browser preferences a reader changes outside the Settings page — the
 * shell's look and layout, and the trade preset amounts — kept on the
 * signed-in account (`PUT /api/social/me/settings`) so they follow the reader
 * to their phone. The device applies the change at once and keeps its own
 * copy, exactly as the sound switch does: nothing waits on a request, and an
 * account that could not store it leaves this device's choice standing.
 *
 * A reader folding a column or cycling the theme makes several changes in a
 * second, and the settings route's bucket is shared with every other account
 * change (30 in ten minutes), so changes are **coalesced**: the latest value
 * of each preference goes in one `PUT` a moment later.
 */

/** How long a change waits for the ones after it, so a burst is one request. */
export const SHELL_SAVE_DELAY_MS = 800;

/** The toast when the account did not keep a change. This device keeps it either way. */
export function prefSaveFailureMessage(what: string, diagnostic: ErrorDiagnostic = {}): string {
  return diagnosticMessage(`${what} changed on this device. Your account couldn’t save it, so your other devices keep theirs.`, diagnostic);
}

/** The saves in flight: each waits for the one before, so the server sees them in the reader's order. */
let saves: Promise<unknown> = Promise.resolve();
/** Changes waiting for their request, and requests not yet answered. */
let waiting = 0;
let flight = 0;

function ordered(run: () => Promise<string | null>): Promise<string | null> {
  flight += 1;
  const saved = saves.then(run).finally(() => {
    flight -= 1;
  });
  saves = saved.catch(() => undefined);
  return saved;
}

/**
 * True while a change of this device's is on its way to the account. A read of
 * the account's settings that answers now may predate it, so the reader's own
 * choice stands and nothing is adopted (`use-account-settings-sync.ts`).
 */
export function accountPrefSavesPending(): boolean {
  return waiting > 0 || flight > 0;
}

/** What the caller wants to know: a refusal to show, and that the account took the change. */
export type ShellSaveWatcher = Readonly<{ report: (message: string) => void; saved: () => void }>;

let queued: Record<string, unknown> = {};
let queuedNames = new Set<ShellPrefName>();
let sender: Readonly<{ getAccessToken: TokenSource; watcher: ShellSaveWatcher; fetch?: typeof globalThis.fetch }> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Keeps one shell preference on the account, together with the others the
 * reader changes in the same moment. Returns at once; a refusal is reported
 * through `report`, and this device keeps the change regardless.
 */
export function queueAccountShellPref<Name extends ShellPrefName>(
  getAccessToken: TokenSource,
  name: Name,
  value: ShellPrefs[Name],
  watcher: ShellSaveWatcher,
  fetch?: typeof globalThis.fetch,
): void {
  queued[SHELL_PREF_FIELDS[name]] = value;
  queuedNames.add(name);
  sender = { getAccessToken, watcher, fetch };
  waiting = 1;
  clearTimeout(timer);
  timer = setTimeout(() => void flushAccountShellPrefs(), SHELL_SAVE_DELAY_MS);
}

/** Sends the waiting changes now (the delay elapsed, or the page is going away). */
export function flushAccountShellPrefs(): Promise<string | null> {
  clearTimeout(timer);
  timer = undefined;
  const shell = queued as ShellChoices;
  const names = [...queuedNames];
  const source = sender;
  queued = {};
  queuedNames = new Set();
  waiting = 0;
  if (names.length === 0 || !source) return Promise.resolve(null);
  return ordered(async () => {
    const result: ApiResult<unknown> = await saveSettings(
      source.fetch ? { getAccessToken: source.getAccessToken, fetch: source.fetch } : { getAccessToken: source.getAccessToken },
      { shell },
    );
    if (result.status === "ok") {
      source.watcher.saved();
      return null;
    }
    const message = prefSaveFailureMessage(shellPrefsLabel(names), result);
    source.watcher.report(message);
    return message;
  });
}

/** The words a failed save names the changed preferences by. */
function shellPrefsLabel(names: readonly ShellPrefName[]): string {
  return names.length === 1 ? SHELL_PREF_LABELS[names[0]!] : "Your display settings";
}

const SHELL_PREF_LABELS: Readonly<Record<ShellPrefName, string>> = {
  theme: "The theme",
  railMini: "The rail",
  asideCollapsed: "The side column",
  amountsHidden: "Hidden amounts",
  hideSmallBalances: "Small balances",
  recapPinned: "The pinned recap",
};

/** Both rows of amount presets on the account. Resolves to the toast to show, or null when kept. */
export function saveAccountTradePresets(
  getAccessToken: TokenSource,
  presets: TradePresets,
  fetch?: typeof globalThis.fetch,
): Promise<string | null> {
  return ordered(async () => {
    const result: ApiResult<unknown> = await saveSettings(fetch ? { getAccessToken, fetch } : { getAccessToken }, {
      trade_presets: { buy: [...presets.buy], sell: [...presets.sell] },
    });
    return result.status === "ok" ? null : prefSaveFailureMessage("Your amount presets", result);
  });
}
