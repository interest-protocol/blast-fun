import { SOCIAL_TRADE_MAX_SLIPPAGE_BPS } from "@blast/core/modules/social/contracts/trade-slippage.ts";

import { isQuickAmount } from "./blocks/home/quick-preset.ts";

/**
 * The ⚡ Preset: what one quick buy spends, the slippage it accepts, and the shares of a balance every
 * trade form offers. The header carries it on
 * every page (Jose, 2026-12-11: one tap, not four), so it is the shell's state and not Home's, and
 * it lives in its own cookie. Before 2026-12-11 it rode in Home's prefs cookie; a reader with only
 * that one keeps their figures through `presetPrefsFrom`, which reads the old shape once.
 */
export const PRESET_PREFS_COOKIE = "blast.preset.v1";
export const PRESET_PREFS_MAX_AGE_S = 365 * 24 * 3_600;

/**
 * Where the preset used to ride: Home's prefs cookie. Named here rather than imported so the shell
 * does not depend on Home's model for a one-time migration; `preset-prefs.test.ts` pins the two
 * spellings together. The fields are read out of it once and then removed from it, so it can never
 * speak for the preset again.
 */
export const LEGACY_PRESET_COOKIE = "blast.appHome.v2";
const PRESET_FIELDS = ["amount", "pay", "amounts", "slippageBps"] as const;

export type QuickPay = "sui" | "usdc";

/** The trader's own shares of a balance: three different whole percents from 1 to 99. Max always follows them. */
export type QuickPercents = readonly [number, number, number];

/** One pick of a trade form's row: a percent of the balance ("25"), or all of it. */
export type AmountPick = `${number}` | "max";
export const percentPick = (percent: number): AmountPick => `${percent}`;
export const amountPicks = (percents: QuickPercents): readonly AmountPick[] => [...percents.map(percentPick), "max"];

export type PresetPrefs = Readonly<{
  /** The one quick-buy amount every ⚡ spends, as typed (`"1"`, `"2.5"`), in `pay`. */
  amount: string;
  pay: QuickPay;
  /** Each pay coin's own amount (`amounts[pay]` is `amount`): switching coin brings its amount back. */
  amounts: Readonly<Record<QuickPay, string>>;
  /** The ⚡ buys' max slippage, in basis points. */
  slippageBps: number;
  percents: QuickPercents;
}>;

export const DEFAULT_PERCENTS: QuickPercents = Object.freeze([25, 50, 75] as const);

/** The board's own figures: a first tap small enough not to think about, in either coin. */
export const DEFAULT_QUICK_AMOUNT: Readonly<Record<QuickPay, string>> = Object.freeze({ sui: "2", usdc: "5" });

/** The ⚡ slippage menu, topped by the most a trade quote accepts (5%) (Jose, 2026-12-03). */
export const SLIPPAGE_CHOICES = [50, 100, 300, SOCIAL_TRADE_MAX_SLIPPAGE_BPS] as const;

export const PRESET_DEFAULT_PREFS: PresetPrefs = Object.freeze({
  amount: DEFAULT_QUICK_AMOUNT.sui,
  pay: "sui",
  amounts: DEFAULT_QUICK_AMOUNT,
  slippageBps: 100,
  percents: DEFAULT_PERCENTS,
});

function pick<T>(value: unknown, choices: readonly T[], fallback: T): T {
  return choices.includes(value as T) ? value as T : fallback;
}

export const isQuickPercent = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 99;

export function areQuickPercents(value: unknown): value is QuickPercents {
  return Array.isArray(value) && value.length === 3 && value.every(isQuickPercent) && new Set(value).size === 3;
}

/**
 * The preset held in a record that carries its fields, whatever else it holds: the preset
 * cookie, or Home's older one. Every field is validated, so a hand-edited cookie cannot set an
 * amount a buy would reject or a slippage above the most a quote accepts.
 */
export function presetPrefsFrom(raw: Record<string, unknown>): PresetPrefs {
  const pay = pick(raw.pay, ["sui", "usdc"] as const, "sui");
  const saved = (typeof raw.amounts === "object" && raw.amounts !== null ? raw.amounts : {}) as Record<string, unknown>;
  const amountOf = (value: unknown, coin: QuickPay) => typeof value === "string" && isQuickAmount(value) ? value : DEFAULT_QUICK_AMOUNT[coin];
  const amount = amountOf(raw.amount ?? saved[pay], pay);
  return {
    pay,
    amount,
    amounts: { sui: pay === "sui" ? amount : amountOf(saved.sui, "sui"), usdc: pay === "usdc" ? amount : amountOf(saved.usdc, "usdc") },
    // A choice saved above today's top (the old 10%) keeps the most the menu offers.
    slippageBps: typeof raw.slippageBps === "number" && raw.slippageBps > SOCIAL_TRADE_MAX_SLIPPAGE_BPS
      ? SOCIAL_TRADE_MAX_SLIPPAGE_BPS
      : pick(raw.slippageBps, SLIPPAGE_CHOICES, PRESET_DEFAULT_PREFS.slippageBps),
    percents: areQuickPercents(raw.percents) ? raw.percents : DEFAULT_PERCENTS,
  };
}

export function parsed(value: string | null | undefined): Record<string, unknown> | null {
  if (!value) return null;
  let raw: unknown;
  try {
    // The server's cookie store hands the value back decoded; `document.cookie` does not.
    raw = JSON.parse(value.startsWith("{") ? value : decodeURIComponent(value));
  } catch {
    return null;
  }
  return typeof raw === "object" && raw !== null ? raw as Record<string, unknown> : null;
}

/**
 * The preset for this visit. `preset` is this cookie; `home` is Home's older cookie, read only while
 * there is no preset cookie yet, so an existing reader's amount and pay coin survive the move and a
 * later Home write can never speak for the preset again.
 */
export function parsePresetPrefs(preset: string | null | undefined, home?: string | null): PresetPrefs {
  const own = parsed(preset);
  if (own) return presetPrefsFrom(own);
  const older = parsed(home);
  return older ? presetPrefsFrom(older) : PRESET_DEFAULT_PREFS;
}

/** Whether Home's old cookie still carries any of the four fields, so there is something to move. */
export function legacyCarriesPreset(home: string | null | undefined): boolean {
  const raw = parsed(home);
  return raw !== null && PRESET_FIELDS.some((field) => field in raw);
}

/**
 * Home's cookie with the four fields taken out, as a Set-Cookie line; `null` when there is nothing
 * to rewrite. Nothing else in it is touched, and a value left with no fields at all clears instead
 * of storing an empty object.
 */
export function legacyCookieLineWithoutPreset(home: string | null | undefined, secure: boolean): string | null {
  const raw = parsed(home);
  if (raw === null || !PRESET_FIELDS.some((field) => field in raw)) return null;
  const rest = Object.fromEntries(Object.entries(raw).filter(([key]) => !PRESET_FIELDS.includes(key as typeof PRESET_FIELDS[number])));
  const flags = `; Path=/; SameSite=Lax${secure ? "; Secure" : ""}`;
  return Object.keys(rest).length === 0
    ? `${LEGACY_PRESET_COOKIE}=; Max-Age=0${flags}`
    : `${LEGACY_PRESET_COOKIE}=${encodeURIComponent(JSON.stringify(rest))}; Max-Age=${PRESET_PREFS_MAX_AGE_S}${flags}`;
}

/** Sets the ⚡ amount, pay coin and slippage; the amount is also kept as that coin's own. */
export function withPresetQuick(prefs: PresetPrefs, next: Readonly<{ amount: string; pay: QuickPay; slippageBps: number }>): PresetPrefs {
  return { ...prefs, amount: next.amount, pay: next.pay, slippageBps: next.slippageBps, amounts: { ...prefs.amounts, [next.pay]: next.amount } };
}

/** Switches the pay coin and brings back that coin's own amount. */
export function withPresetPay(prefs: PresetPrefs, pay: QuickPay): PresetPrefs {
  return { ...prefs, pay, amount: prefs.amounts[pay] };
}

function presetPrefsValue(prefs: PresetPrefs): string {
  return encodeURIComponent(JSON.stringify({ amount: prefs.amount, pay: prefs.pay, amounts: prefs.amounts, slippageBps: prefs.slippageBps, percents: prefs.percents }));
}

const DEFAULT_PRESET_VALUE = presetPrefsValue(PRESET_DEFAULT_PREFS);

/**
 * The cookie line for these prefs. Back at the defaults it clears the cookie instead of storing
 * them, so a reader who never changed the preset carries none and the shared page cache still
 * serves them (`isAnonymousPageRequest`).
 */
export function presetPrefsCookieLine(prefs: PresetPrefs, secure: boolean): string {
  const flags = `; Path=/; SameSite=Lax${secure ? "; Secure" : ""}`;
  const value = presetPrefsValue(prefs);
  return value === DEFAULT_PRESET_VALUE
    ? `${PRESET_PREFS_COOKIE}=; Max-Age=0${flags}`
    : `${PRESET_PREFS_COOKIE}=${value}; Max-Age=${PRESET_PREFS_MAX_AGE_S}${flags}`;
}
