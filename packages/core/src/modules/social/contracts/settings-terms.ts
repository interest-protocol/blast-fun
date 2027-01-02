// What a page needs of `settings.ts` without building its checks: names, paths, limits and plain figures.

/**
 * The caller's settings (canonical UI §7), account required.
 *
 * `GET /api/social/me/settings` (no bucket, `private, no-store`): every
 * stored setting, `SocialSettingsResponse`.
 *
 * `PUT /api/social/me/settings` (bucket `social_account_update`): any of the
 * fields below; a client sends only the ones that changed, and the answer is
 * every stored setting after the change. JSON Schemas:
 * `schemas/settings-request.schema.json` and
 * `schemas/settings-response.schema.json`.
 *
 * - Every account and portfolio is public (Jose, 2026-12-18: wallets and
 *   trades are onchain), so there is no privacy or portfolio switch. Older
 *   pages still send `private` and `public_portfolio`; they are accepted and
 *   ignored. The answer still carries `privacy` (always "public"),
 *   `sharing_since_ms` and `public_portfolio` (always true) for pages already
 *   open.
 * - `commit_too_coin_type` is the coin a hold-to-commit pays with: a canonical
 *   coin type, or null for each sale's own quote coin (the default). A hold
 *   never pays with another coin when this one is not held.
 * - `explorer` is where the account's transaction links open.
 * - `sound` (R3-12; off until chosen, amending OA-25 Q3a) is the Feel layer's
 *   "Sound" switch. `GET` answers **null while the account has never chosen**
 *   — sound is then off, as for a visitor — and `true`/`false` once it has.
 *   `PUT` takes only a boolean: a choice is made by the reader flipping a
 *   switch (or by a session handing the account the choice this device
 *   already holds), never reset to "no choice". The browser's live flag is per
 *   device; a session copies an explicit choice onto the device when it
 *   starts, and each toggle while signed in writes it back.
 * - `right_click_buy` (Jose, 2026-12-23): a right-click on a coin in a list
 *   buys it, as its quick buy button does. It spends money, so it is off until
 *   the reader turns it on, on every device of the account.
 * - `notifications` (OA-11) sets any of the eight switches; the others keep
 *   their value. An account that never changed one has them all on.
 */
export const SOCIAL_EXPLORERS = ["suiscan", "suivision"] as const;
export type SocialExplorer = (typeof SOCIAL_EXPLORERS)[number];
/** The design's default (FEATURE-MAP §20). */
export const DEFAULT_SOCIAL_EXPLORER: SocialExplorer = "suiscan";

export function isSocialExplorer(value: unknown): value is SocialExplorer {
  return SOCIAL_EXPLORERS.some((explorer) => explorer === value);
}

/**
 * The stored notification switches. `opens_soon` decides nothing since a
 * follow always sends its alert (2026-12-23), and no screen shows it. The
 * others, in the design's order: "80% filled", "Last hour", "Funded", "Claims
 * open", "Unlocks", "People you follow", "Up since your call".
 */
export const NOTIFICATION_PREFERENCE_KEYS = [
  "opens_soon",
  "almost_full",
  "last_hour",
  "funded",
  "claims_open",
  "unlocks",
  "people_you_follow",
  "call_moves",
] as const;
export type NotificationPreferenceKey = (typeof NOTIFICATION_PREFERENCE_KEYS)[number];
export type NotificationPreferences = Readonly<Record<NotificationPreferenceKey, boolean>>;

/** Every switch on: an account's preferences until it changes one. */
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = Object.freeze({
  opens_soon: true,
  almost_full: true,
  last_hour: true,
  funded: true,
  claims_open: true,
  unlocks: true,
  people_you_follow: true,
  call_moves: true,
});

/**
 * The shell's own look and layout (`blast-ui/prefs.ts`), account-owned since
 * 0175 so it follows the reader to their phone. The device keeps a copy as
 * its pre-paint cache (`SHELL_PREFS_BOOT_SCRIPT`), written from the account
 * on sync; a visitor's copy stays on the device. `rail_mini`,
 * `aside_collapsed` and `recap_pinned` describe a wide window's columns: a
 * phone stores them untouched and applies none of them.
 */
export const SHELL_THEMES = ["system", "light", "dark"] as const;
export type ShellTheme = (typeof SHELL_THEMES)[number];

/**
 * The four amount buttons of each trade side, account-owned since 0175: a buy
 * is a USD amount, a sell a percent of the holding, and `max` on either side
 * is everything. They fill the buy and sell presets in Blast mode and the
 * amount buttons of every Buy sheet, so the amounts a reader set on a desktop
 * are the ones their phone offers.
 */
export const TRADE_PRESET_SIDES = ["buy", "sell"] as const;
export type TradePresetSide = (typeof TRADE_PRESET_SIDES)[number];
export const TRADE_PRESET_SLOT_COUNT = 4;
/** The longest preset the rules accept: nine whole digits, a point and two decimals. */
export const TRADE_PRESET_MAX_CHARS = 12;

/**
 * Why one preset is refused, or null when it is valid. The rule, not its
 * words: the browser turns a code into the line under its field, and the
 * `PUT` refuses the same values the editor does.
 */
export const TRADE_PRESET_PROBLEMS = ["empty", "not-a-number", "too-many-decimals", "too-large", "not-above-zero", "above-100"] as const;
export type TradePresetProblem = (typeof TRADE_PRESET_PROBLEMS)[number];

export function tradePresetProblem(side: TradePresetSide, value: string): TradePresetProblem | null {
  if (value === "max") return null;
  if (value === "") return "empty";
  if (!/^\d+(?:\.\d+)?$/.test(value)) return "not-a-number";
  // Canonical amounts only: `050` is `50` written oddly, and the stored value is the one the buttons show.
  if (/^0\d/.test(value)) return "not-a-number";
  if (/\.\d{3,}$/.test(value)) return "too-many-decimals";
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(value)) return "too-large";
  if (Number(value) <= 0) return "not-above-zero";
  if (side === "sell" && Number(value) > 100) return "above-100";
  return null;
}

/**
 * The same rules as one pattern, so the generated JSON Schema refuses what
 * `tradePresetProblem` refuses (a refinement does not travel into a schema):
 * `max`, or an amount above zero with at most two decimals — nine whole
 * digits to buy with, a hundred at most to sell.
 */
export const TRADE_PRESET_PATTERNS: Readonly<Record<TradePresetSide, RegExp>> = {
  buy: /^(?:max|(?=.*[1-9])(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?)$/,
  sell: /^(?:max|100(?:\.0{1,2})?|(?=.*[1-9])(?:0|[1-9]\d?)(?:\.\d{1,2})?)$/,
};

export const SOCIAL_SETTINGS_ROUTE = "PUT /api/social/me/settings";
export const SOCIAL_SETTINGS_READ_ROUTE = "GET /api/social/me/settings";
export const SOCIAL_SETTINGS_PATH = "/api/social/me/settings";
