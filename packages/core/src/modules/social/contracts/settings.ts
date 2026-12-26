import { z } from "zod";

import { financialCoinTypeSchema } from "./financial-wire.ts";
import { SOCIAL_PRIVACY } from "./me.ts";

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
export const SOCIAL_EXPLORERS = ["devxplorer", "suiscan", "suivision", "tide"] as const;
export type SocialExplorer = (typeof SOCIAL_EXPLORERS)[number];
/** The design's default (FEATURE-MAP §20). */
export const DEFAULT_SOCIAL_EXPLORER: SocialExplorer = "suiscan";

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

export const shellPreferencesSchema = z.strictObject({
  theme: z.enum(SHELL_THEMES),
  /** The left rail at its narrow width. */
  rail_mini: z.boolean(),
  /** Home's right column folded. */
  aside_collapsed: z.boolean(),
  /** The privacy eye: balances read as dots. */
  amounts_hidden: z.boolean(),
  /** Leave holdings under one whole coin out of lists, without changing totals. */
  hide_small_balances: z.boolean(),
  /** Home's recap pinned above the feed. */
  recap_pinned: z.boolean(),
});

export type ShellPreferences = Readonly<z.infer<typeof shellPreferencesSchema>>;
export type ShellPreferenceName = keyof ShellPreferences;

/**
 * What the account has chosen, field by field. A field it has never chosen is
 * absent, and the device keeps its own value: the browser's default follows the
 * window (a narrow desktop opens with the rail folded), so an account's
 * "default" must never be adopted over a reader's stored choice.
 */
export const shellChoicesSchema = shellPreferencesSchema.partial();
export type ShellChoices = Readonly<z.infer<typeof shellChoicesSchema>>;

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

const presetRow = (side: TradePresetSide) =>
  z
    .array(z.string().max(TRADE_PRESET_MAX_CHARS).regex(TRADE_PRESET_PATTERNS[side]))
    .length(TRADE_PRESET_SLOT_COUNT)
    .refine((values) => values.every((value) => tradePresetProblem(side, value) === null), {
      message: `Each ${side} preset is ${side === "buy" ? "a USD amount" : "a percent up to 100"} with at most two decimals, or max`,
    })
    .readonly();

export const tradePresetsSchema = z.strictObject({ buy: presetRow("buy"), sell: presetRow("sell") });

export type TradePresets = Readonly<z.infer<typeof tradePresetsSchema>>;

/** `$50 / $100 / $500 / Max` to buy with, a quarter, half, three quarters or all of a holding to sell. */
export const DEFAULT_TRADE_PRESETS: TradePresets = Object.freeze(
  tradePresetsSchema.parse({ buy: ["50", "100", "500", "max"], sell: ["25", "50", "75", "max"] }),
);

/**
 * The same two shapes as the answer reads them. A `GET` is read by a bundle
 * that may be older than the server, so a field the server adds inside one of
 * these must not break the tab that is open when it ships: the answer's copies
 * ignore an unknown key and leave it out of the value, while every field rule
 * still holds (Jose, 2026-12-04: "schemas should not throw with unknown fields
 * only wrong fields to allow additive features to be shipped fast"). The
 * request's copies above stay closed, because a `PUT` naming a field this
 * server does not keep is the caller's mistake and is told so.
 */
const shellChoicesResponseSchema = shellChoicesSchema.strip();
const tradePresetsResponseSchema = tradePresetsSchema.strip();

export const SOCIAL_SETTINGS_ROUTE = "PUT /api/social/me/settings";
export const SOCIAL_SETTINGS_READ_ROUTE = "GET /api/social/me/settings";
export const SOCIAL_SETTINGS_PATH = "/api/social/me/settings";

export const socialExplorerSchema = z.enum(SOCIAL_EXPLORERS);

export function isSocialExplorer(value: unknown): value is SocialExplorer {
  return socialExplorerSchema.safeParse(value).success;
}

const notificationPreferencesSchema = z.strictObject(Object.fromEntries(
  NOTIFICATION_PREFERENCE_KEYS.map((key) => [key, z.boolean()]),
) as Record<NotificationPreferenceKey, z.ZodBoolean>);

const notificationChangesSchema = notificationPreferencesSchema.partial();

export const socialSettingsRequestSchema = z.strictObject({
  // Ignored: every account is public (0211); older pages still send these.
  private: z.boolean().optional(),
  public_portfolio: z.boolean().optional(),
  commit_too_coin_type: z.xor([z.null(), financialCoinTypeSchema]).optional(),
  explorer: socialExplorerSchema.optional(),
  sound: z.boolean().optional(),
  blast_mode_confirm_actions: z.boolean().optional(),
  withdrawal_undo: z.boolean().optional(),
  right_click_buy: z.boolean().optional(),
  shell: shellChoicesSchema.optional(),
  trade_presets: tradePresetsSchema.optional(),
  notifications: notificationChangesSchema.optional(),
}).meta({
  title: "Social settings update",
  description: "PUT /api/social/me/settings body. Closed; send only the fields that changed. private and public_portfolio are accepted and ignored: every account is public, and older pages still send them. commit_too_coin_type null means each sale's own quote coin; sound is a choice, so only a boolean (never null) is accepted; shell takes any of the shell preferences, and trade_presets takes all four amounts of both sides at once.",
});

export type SocialSettingsRequest = Readonly<z.infer<typeof socialSettingsRequestSchema>>;

export const socialSettingsResponseSchema = z.strictObject({
  privacy: z.enum(SOCIAL_PRIVACY),
  sharing_since_ms: z.xor([
    z.null(),
    z.number().nonnegative().refine(Number.isInteger).meta({ type: "integer" }),
  ]),
  commit_too_coin_type: z.xor([z.null(), financialCoinTypeSchema]),
  public_portfolio: z.boolean(),
  explorer: socialExplorerSchema,
  sound: z.xor([z.null(), z.boolean()]),
  blast_mode_confirm_actions: z.boolean(),
  /** Only true enables the three-second withdrawal Undo window. Older servers omit it. */
  withdrawal_undo: z.boolean().optional(),
  /** Only true lets a right-click on a coin buy it. Older servers omit it. */
  right_click_buy: z.boolean().optional(),
  /**
   * Absent from a server that does not keep the shell preferences yet (before
   * 0175): the device then keeps its own, exactly as it does for a field the
   * account has never chosen. Present with nothing chosen is `{}`.
   */
  shell: shellChoicesResponseSchema.optional(),
  /**
   * Absent from a server that does not keep the amounts yet (before 0175),
   * which is not `null`: `null` is an account that has not set them, and this
   * device may hand its own up, while absent means there is nowhere to hand
   * them to.
   */
  trade_presets: z.xor([z.null(), tradePresetsResponseSchema]).optional(),
  notifications: notificationPreferencesSchema,
}).meta({
  title: "Social settings of the caller",
  description: "GET and PUT /api/social/me/settings 200: every stored setting (privacy, sharing start, hold pay coin (null: the sale's own coin), public portfolio, explorer, the Feel layer's sound switch (null until the account chooses), the shell's look and layout the account has chosen (a field it has never chosen is absent, and the device keeps its own), the trade preset amounts (null until the account sets them), the eight notification switches). shell and trade_presets are themselves absent from a server that does not keep them yet, and those two objects read an answer carrying a field this reader has never heard of; every other object here, notifications among them, still refuses one.",
});

export type SocialSettingsResponse = Readonly<z.infer<typeof socialSettingsResponseSchema>>;
