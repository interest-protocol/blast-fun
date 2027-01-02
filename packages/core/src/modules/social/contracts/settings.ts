import { z } from "zod";
import { financialCoinTypeSchema } from "./financial-wire.ts";
import { SOCIAL_PRIVACY } from "./me.ts";
import { NOTIFICATION_PREFERENCE_KEYS, SHELL_THEMES, SOCIAL_EXPLORERS, TRADE_PRESET_MAX_CHARS, TRADE_PRESET_PATTERNS, TRADE_PRESET_SLOT_COUNT, tradePresetProblem, type NotificationPreferenceKey, type TradePresetSide } from "./settings-terms.ts";

export * from "./settings-terms.ts";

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

export const socialExplorerSchema = z.enum(SOCIAL_EXPLORERS);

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
