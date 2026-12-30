import { z } from "zod";

import { socialRequestIdSchema, socialUuidSchema } from "./primitives.ts";

/**
 * The coin chart's setup, kept on the account so it is the same on every device (Jose, 2026-12-30): its settings, the
 * layouts the reader named, and their drawings on each coin. A visitor's setup stays on the device.
 *
 * - `GET CHART_SETUP_PATH` answers all of it, with one coin's drawings when `?coin=` names the coin.
 * - `PUT CHART_SETUP_PATH` names the layout the chart is on (null: none), turns it on, and saves the settings that changed
 *   into it. Two devices that change different settings both keep theirs.
 * - `PUT CHART_LAYOUT_PATH` with `settings` saves a new layout and turns it on; without, it renames one.
 * - `DELETE CHART_LAYOUT_PATH` removes one. The chart then has no named layout on.
 * - `PUT CHART_DRAWINGS_PATH` adds, replaces and removes single drawings of one coin, so two devices never write over each
 *   other's. Drawings belong to the coin, not to a layout.
 *
 * Every write answers 204 and can be repeated. `owner` is the account the page thinks it saves for: a write that waited
 * through a change of account is refused with `invalid_request`.
 *
 * The server does not know the settings or the drawing tools, so the page can add either without a release here. The page
 * leaves out what it cannot read, and never sends it back changed.
 */
export const CHART_SETUP_PATH = "/api/social/me/chart-setup";
export const CHART_DRAWINGS_PATH = "/api/social/me/chart-setup/drawings";
export const CHART_LAYOUT_PREFIX = "/api/social/me/chart-setup/layouts/";
export const CHART_LAYOUT_PATH = "/api/social/me/chart-setup/layouts/:layout_id";

export const CHART_SETTINGS_MAX = 64;
export const CHART_SETTING_CHARS = 2_000;
export const CHART_LAYOUTS_MAX = 20;
export const CHART_LAYOUT_NAME_CHARS = 40;
export const CHART_DRAWINGS_PER_COIN = 100;
export const CHART_DRAWING_CHARS = 16_000;
/** All of an account's drawings together: some thousands of lines. */
export const CHART_DRAWINGS_MAX_BYTES = 2_000_000;
/** One write. A device that hands up more drawings than fit sends them in several. */
export const CHART_SETUP_BODY_BYTES = 64 * 1_024;

/** PostgreSQL stores neither a NUL nor half of a surrogate pair. */
const storable = (text: string) => !text.includes("\0") && text.isWellFormed();
const storableDeep = (value: unknown): boolean => {
  if (typeof value === "string") return storable(value);
  if (typeof value !== "object" || value === null) return true;
  return Object.entries(value).every(([key, child]) => storable(key) && storableDeep(child));
};

const settingNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const settingSchema = z.string().max(CHART_SETTING_CHARS).refine(storable);
const few = (settings: object) => Object.keys(settings).length <= CHART_SETTINGS_MAX;

/** By name, as the page keeps them on the device: `style`, `indicators`, `phone-indicators`. */
export const chartSettingsSchema = z.record(settingNameSchema, settingSchema).refine(few);
export type ChartSettings = Readonly<z.infer<typeof chartSettingsSchema>>;
/** Only the settings that changed; null forgets one. */
const settingChangesSchema = z.record(settingNameSchema, settingSchema.nullable()).refine(few);
export type ChartSettingChanges = Readonly<z.infer<typeof settingChangesSchema>>;

/** The coin's key on the page, as its drawings are kept on the device. */
export const chartCoinSchema = z.string().min(1).max(512).refine(storable);
const drawingIdSchema = z.string().min(1).max(64).refine(storable);

/** What every drawing has. The page adds what its tool needs, and that comes back as it was sent. */
const drawingSchema = z.looseObject({ id: drawingIdSchema, tool: z.string().min(1).max(40), points: z.array(z.unknown()) });
export type StoredChartDrawing = Readonly<z.infer<typeof drawingSchema>>;

export const chartSetupWriteSchema = z.strictObject({
  owner: socialUuidSchema,
  layout_id: socialRequestIdSchema.nullable(),
  settings: settingChangesSchema.optional(),
});
export type ChartSetupWrite = Readonly<z.infer<typeof chartSetupWriteSchema>>;

export const chartLayoutWriteSchema = z.strictObject({
  owner: socialUuidSchema,
  name: z.string().trim().min(1).max(CHART_LAYOUT_NAME_CHARS).regex(/^\P{Cc}+$/u).refine(storable),
  settings: chartSettingsSchema.optional(),
});
export type ChartLayoutWrite = Readonly<z.infer<typeof chartLayoutWriteSchema>>;

export const chartDrawingsWriteSchema = z.strictObject({
  owner: socialUuidSchema,
  coin: chartCoinSchema,
  /** New drawings, and changed ones under the id they had. */
  put: z.array(drawingSchema.refine((drawing) => JSON.stringify(drawing).length <= CHART_DRAWING_CHARS && storableDeep(drawing)))
    .max(CHART_DRAWINGS_PER_COIN)
    .refine((drawings) => new Set(drawings.map(({ id }) => id)).size === drawings.length)
    .optional(),
  remove: z.array(drawingIdSchema).max(CHART_DRAWINGS_PER_COIN).optional(),
});
export type ChartDrawingsWrite = Readonly<z.infer<typeof chartDrawingsWriteSchema>>;

export const chartSetupSchema = z.object({
  owner: socialUuidSchema,
  /** False until the account saves a setting or a layout: the page may then hand up what this device has. */
  saved: z.boolean(),
  /** The named layout that is on, or null. */
  layout_id: socialRequestIdSchema.nullable(),
  /** The settings while no named layout is on. */
  settings: chartSettingsSchema,
  /** The oldest first. */
  layouts: z.array(z.object({ layout_id: socialRequestIdSchema, name: z.string(), settings: chartSettingsSchema })),
  /** The named coin's drawings in the order they were drawn; absent when the request names no coin. */
  drawings: z.array(drawingSchema).optional(),
});
export type ChartSetup = Readonly<z.infer<typeof chartSetupSchema>>;
