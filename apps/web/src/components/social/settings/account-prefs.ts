"use client";

import { diagnosticMessage, type ErrorDiagnostic } from "#web/lib/errors.ts";
import {
  SHELL_PREF_FIELDS,
  type ShellPrefName,
  type ShellPrefs,
} from "#web/components/blast-ui/prefs.ts";
import type { TradePresets } from "@blast/core/web/contracts/settings.ts";

import type { ApiResult, TokenSource } from "#web/components/social/social-api.ts";
import { saveSettings } from "./settings-client";

/**
 * The browser preferences a reader changes outside the Settings page — the
 * shell's look and layout, and the trade preset amounts — kept on the
 * signed-in account (`PUT /api/social/me/settings`) so they follow the reader
 * to their phone. The device applies the change at once and keeps its own
 * copy, exactly as the sound switch does: nothing waits on a request, and an
 * account that could not store it leaves this device's choice standing.
 */

/** The toast when the account did not keep a change. This device keeps it either way. */
export function prefSaveFailureMessage(what: string, diagnostic: ErrorDiagnostic = {}): string {
  return diagnosticMessage(`${what} changed on this device. Your account couldn’t save it, so your other devices keep theirs.`, diagnostic);
}

/** The saves in flight: each waits for the one before, so the server sees them in the reader's order. */
let saves: Promise<unknown> = Promise.resolve();

function ordered(run: () => Promise<string | null>): Promise<string | null> {
  const saved = saves.then(run);
  saves = saved.catch(() => undefined);
  return saved;
}

/** One shell preference on the account. Resolves to the toast to show, or null when it was kept. */
export function saveAccountShellPref<Name extends ShellPrefName>(
  getAccessToken: TokenSource,
  name: Name,
  value: ShellPrefs[Name],
  fetch?: typeof globalThis.fetch,
): Promise<string | null> {
  return ordered(async () => {
    const result: ApiResult<unknown> = await saveSettings(fetch ? { getAccessToken, fetch } : { getAccessToken }, {
      shell: { [SHELL_PREF_FIELDS[name]]: value },
    });
    return result.status === "ok" ? null : prefSaveFailureMessage(SHELL_PREF_LABELS[name], result);
  });
}

/** The words a failed save names the preference by. */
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
