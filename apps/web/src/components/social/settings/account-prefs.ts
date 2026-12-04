"use client";

import { diagnosticMessage, type ErrorDiagnostic } from "#web/lib/errors.ts";
import {
  SHELL_PREF_FIELDS,
  type ShellPrefName,
  type ShellPrefs,
} from "#web/components/blast-ui/prefs.ts";
import type {
  ShellChoices,
  SocialSettingsResponse,
  TradePresets,
} from "@blast/core/web/contracts/settings.ts";

import type { ApiResult, TokenSource } from "#web/components/social/social-api.ts";
import { markTradePresetsSaved } from "#web/components/social/trade/trade-preset-amounts.ts";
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
 * of each preference goes in one `PUT` a moment later. A burst that ends
 * where it began still sends: what the account holds is only ever known from
 * an answer this device may never have received.
 */

/**
 * Whether the account's server keeps the shell preferences and the amounts at
 * all (migration 0175). A settings answer that leaves one of them out is a
 * server that does not keep it yet: a `PUT` naming it would be refused as a
 * field the route does not know, which would cost the reader an error toast on
 * every change and spend one of the thirty account changes a ten minutes
 * allows — shared with their real Settings saves. So until an answer carries
 * the field, the device keeps the change and sends nothing. Both start true:
 * a device that has not read the settings yet behaves as it always has, and
 * one refused save teaches it nothing worse than today.
 */
let kept = { shell: true, presets: true };

/** Whether the account's server keeps the amount presets, so a save is worth making. */
export function accountKeepsTradePresets(): boolean {
  return kept.presets;
}

/** What the latest settings answer says the server keeps. */
export function noteSettingsKept(settings: Pick<SocialSettingsResponse, "shell" | "trade_presets">): void {
  kept = { shell: settings.shell !== undefined, presets: settings.trade_presets !== undefined };
}

/** How long a change waits for the ones after it, so a burst is one request. */
export const SHELL_SAVE_DELAY_MS = 800;
/** A save the server never answers must not block this device's reads for ever. */
const SAVE_TIMEOUT_MS = 20_000;

/** The toast when the account did not keep a change. This device keeps it either way. */
export function prefSaveFailureMessage(what: string, diagnostic: ErrorDiagnostic = {}): string {
  return diagnosticMessage(`${what} changed on this device. Your account couldn’t save it, so your other devices keep theirs.`, diagnostic);
}

/** The saves in flight: each waits for the one before, so the server sees them in the reader's order. */
let saves: Promise<unknown> = Promise.resolve();
/** Changes waiting for their request, and requests not yet answered. */
let waiting = 0;
let flight = 0;
/** How many saves have settled: a read that spans one of them cannot be adopted. */
let settled = 0;

function ordered(run: () => Promise<string | null>): Promise<string | null> {
  flight += 1;
  const saved = saves.then(run).finally(() => {
    flight -= 1;
    settled += 1;
  });
  saves = saved.catch(() => undefined);
  return saved;
}

/**
 * Where this device's saves stand: how many have settled, and whether one is
 * on its way. A read of the account's settings compares both, so an answer
 * that may have been read before this device's change is never adopted
 * (`use-account-settings-sync.ts`).
 */
export function accountPrefSaveMark(): Readonly<{ settled: number; pending: boolean }> {
  return { settled, pending: waiting > 0 || flight > 0 };
}

/** True while a change of this device's is on its way to the account. */
export function accountPrefSavesPending(): boolean {
  return waiting > 0 || flight > 0;
}

/** What the caller wants to know: a refusal to show, and the account's settings as saved. */
export type ShellSaveWatcher = Readonly<{
  report: (message: string) => void;
  saved: (settings: SocialSettingsResponse) => void;
}>;

type Queue = Readonly<{
  accountId: string;
  getAccessToken: TokenSource;
  watcher: ShellSaveWatcher;
  fetch?: typeof globalThis.fetch;
}>;

let queued: Record<string, unknown> = {};
let queuedNames = new Set<ShellPrefName>();
let sender: Queue | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Keeps one shell preference on the account, together with the others the
 * reader changes in the same moment. Returns at once; a refusal is reported
 * through the watcher, and this device keeps the change regardless.
 */
export function queueAccountShellPref<Name extends ShellPrefName>(
  accountId: string,
  getAccessToken: TokenSource,
  name: Name,
  value: ShellPrefs[Name],
  watcher: ShellSaveWatcher,
  fetch?: typeof globalThis.fetch,
): void {
  // Nowhere to keep it yet: this device applies and keeps the change on its own.
  // Anything already waiting is forgotten with it, because a later change cannot
  // replace a value this never queued — leaving it would send the older choice if
  // the server started keeping them before the waiting save ran.
  if (!kept.shell) {
    dropQueuedShellPrefs();
    return;
  }
  // Another account signed in while a change waited: that change was theirs, not this one's.
  if (sender && sender.accountId !== accountId) dropQueuedShellPrefs();
  queued[SHELL_PREF_FIELDS[name]] = value;
  queuedNames.add(name);
  sender = { accountId, getAccessToken, watcher, fetch };
  waiting = 1;
  clearTimeout(timer);
  timer = setTimeout(() => void flushAccountShellPrefs(), SHELL_SAVE_DELAY_MS);
}

/**
 * Which set of waiting changes is the current one. A save that is already on its
 * way to the route cannot be taken out of the queue it waits in, so it carries
 * this instead and checks it before sending: a batch from a set that has since
 * been forgotten is no longer anybody's choice, and sending it would write a
 * value the reader has already changed.
 */
let generation = 0;

/** Forgets what is waiting (another account signed in): the device keeps its own values. */
export function dropQueuedShellPrefs(): void {
  clearTimeout(timer);
  timer = undefined;
  queued = {};
  queuedNames = new Set();
  sender = null;
  waiting = 0;
  generation += 1;
}

/**
 * Sends the waiting changes now (the delay elapsed, or the page is going
 * away). `leaving` lets the request outlive the page.
 *
 * A save still waits for the one before it, `leaving` included: two saves of
 * the same preference must not cross, or the older value lands last and the
 * account keeps the wrong one. So a change made in the moment a page ends,
 * with an earlier save still in flight, may never leave — the device keeps and
 * applies it, and the account takes it the next time the reader changes it,
 * exactly as it would after any refused save.
 */
export function flushAccountShellPrefs(leaving = false): Promise<string | null> {
  clearTimeout(timer);
  timer = undefined;
  const shell = queued as ShellChoices;
  const names = [...queuedNames];
  const source = sender;
  queued = {};
  queuedNames = new Set();
  waiting = 0;
  if (names.length === 0 || !source) return Promise.resolve(null);
  const batch = generation;
  return ordered(async () => {
    // Superseded while this waited its turn: the reader has changed their mind, or
    // another account signed in. The device keeps what it applied either way.
    if (generation !== batch) return null;
    // Read again at the moment of sending, not when the change was made: the first
    // settings answer may have arrived while this change waited its turn, and said
    // the server does not keep the look yet. The device has already applied and kept
    // it, and nothing is marked saved, so the account takes it the next time the
    // reader changes it — exactly as after a refused save.
    if (!kept.shell) return null;
    const result: ApiResult<SocialSettingsResponse> = await saveSettings(
      {
        getAccessToken: source.getAccessToken,
        ...(source.fetch ? { fetch: source.fetch } : {}),
        // A tab switch fires `visibilitychange` too, and that page lives on: a request
        // that never answers would hold every later save behind it.
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
      },
      { shell },
      leaving,
    );
    if (result.status === "ok") {
      source.watcher.saved(result.body);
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
  // Nowhere to keep them yet. The device owns them, and they are not marked
  // saved, so they are handed up on the first read that carries the field.
  if (!kept.presets) return Promise.resolve(null);
  return ordered(async () => {
    // And again here, in case an answer landed while this save waited behind another.
    if (!kept.presets) return null;
    const result: ApiResult<unknown> = await saveSettings(
      { getAccessToken, signal: AbortSignal.timeout(SAVE_TIMEOUT_MS), ...(fetch ? { fetch } : {}) },
      { trade_presets: { buy: [...presets.buy], sell: [...presets.sell] } },
    );
    if (result.status !== "ok") return prefSaveFailureMessage("Your amount presets", result);
    // The account has them now, so they are never handed to another account signing in here.
    markTradePresetsSaved(presets);
    return null;
  });
}
