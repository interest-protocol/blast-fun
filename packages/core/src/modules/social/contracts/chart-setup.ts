import { isValidStructTag, normalizeStructTag } from "@mysten/sui/utils";
import { z } from "zod";

import { socialRequestIdSchema, socialUuidSchema } from "./primitives.ts";

/**
 * The coin chart's setup, kept on the account so it is the same on every device (Jose, 2026-12-30): its settings, the
 * layouts the reader named, and their drawings on each coin. A visitor's setup stays on the device.
 *
 * - `GET CHART_SETUP_PATH` answers all of it, with one coin's drawings when `?coin=` names the coin.
 * - `PUT CHART_SETUP_PATH` names the layout the chart is on (null: none), turns it on, and saves the settings that changed
 *   into it. Two devices that change different settings both keep theirs.
 * - `PUT CHART_LAYOUT_PATH` with `settings` saves a new layout and turns it on, and changes nothing when that layout is
 *   already there; without `settings`, it renames one.
 * - `DELETE CHART_LAYOUT_PATH` removes one. The chart then has no named layout on.
 * - `PUT CHART_DRAWINGS_PATH` adds, replaces and removes single drawings of one coin, so two devices never write over each
 *   other's. Drawings belong to the coin, not to a layout.
 *
 * Every write answers 204 and carries three fields:
 *
 * - `owner` is the account the page saves for. A write that waited through a change of account is refused with
 *   `invalid_request`.
 * - `writer` is an id the page makes when it opens, and `sequence` counts its writes from 1. The page sends one write at a
 *   time and repeats it unchanged until it is answered, then sends the next. A write at or below the writer's last one also
 *   answers 204 and changes nothing, so a late copy never undoes what came after it, on this device or another. A write
 *   left unanswered when the page closes is kept on the device with its writer and sequence, and sent first next time.
 *
 * Between devices the write that arrives last wins: a drawing moved on one after it was deleted on the other is back.
 *
 * The server does not know the settings or the drawing tools, so the page can add either without a release here. The page
 * leaves out what it cannot read, and never sends it back changed.
 */
export const CHART_SETUP_PATH = "/api/social/me/chart-setup";
export const CHART_DRAWINGS_PATH = "/api/social/me/chart-setup/drawings";
export const CHART_LAYOUT_PREFIX = "/api/social/me/chart-setup/layouts/";
export const CHART_LAYOUT_PATH = "/api/social/me/chart-setup/layouts/:layout_id";

export const CHART_SETTINGS_MAX = 64;
export const CHART_LAYOUTS_MAX = 20;
export const CHART_LAYOUT_NAME_CHARS = 40;
export const CHART_DRAWINGS_PER_COIN = 100;
/** Bytes of JSON in UTF-8: one set of settings, one drawing, one coin's drawings, and all of an account's drawings. */
export const CHART_SETTINGS_BYTES = 16_000;
export const CHART_DRAWING_BYTES = 16_000;
export const CHART_COIN_DRAWINGS_BYTES = 256_000;
export const CHART_DRAWINGS_BYTES = 2_000_000;
/** One write. A device that hands up more drawings than fit sends them in several. */
export const CHART_SETUP_BODY_BYTES = 64 * 1_024;

const fits = (value: unknown, bytes: number) => new TextEncoder().encode(JSON.stringify(value)).length <= bytes;

/** PostgreSQL stores neither a NUL nor half of a surrogate pair. */
const storable = (text: string) => !text.includes("\0") && text.isWellFormed();
const storableDeep = (value: unknown): boolean => {
  if (typeof value === "string") return storable(value);
  if (typeof value !== "object" || value === null) return true;
  return Object.entries(value).every(([key, child]) => storable(key) && storableDeep(child));
};

const settingNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const settingSchema = z.string().refine(storable);
const settingsFit = (settings: object) => Object.keys(settings).length <= CHART_SETTINGS_MAX && fits(settings, CHART_SETTINGS_BYTES);

/** By name, as the page keeps them on the device: `style`, `indicators`, `phone-indicators`. */
export const chartSettingsSchema = z.record(settingNameSchema, settingSchema).refine(settingsFit);
export type ChartSettings = Readonly<z.infer<typeof chartSettingsSchema>>;
/** Only the settings that changed; null forgets one. */
const settingChangesSchema = z.record(settingNameSchema, settingSchema.nullable()).refine(settingsFit);
export type ChartSettingChanges = Readonly<z.infer<typeof settingChangesSchema>>;

/** The coin's type in any spelling; its drawings are kept under the full one. */
export const chartCoinSchema = z.string().max(512).refine(isValidStructTag).transform((coin) => normalizeStructTag(coin)).pipe(z.string().max(512));
const drawingIdSchema = z.string().min(1).max(64).refine(storable);

/** What every drawing has. The page adds what its tool needs, and that comes back as it was sent. */
const drawingSchema = z.looseObject({ id: drawingIdSchema, tool: z.string().min(1).max(40), points: z.array(z.unknown()) });
export type StoredChartDrawing = Readonly<z.infer<typeof drawingSchema>>;

const writeSchema = z.strictObject({
  owner: socialUuidSchema,
  writer: socialRequestIdSchema,
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});
export type ChartWrite = Readonly<z.infer<typeof writeSchema>>;

export const chartSetupWriteSchema = writeSchema.extend({
  layout_id: socialRequestIdSchema.nullable(),
  settings: settingChangesSchema.optional(),
});
export type ChartSetupWrite = Readonly<z.infer<typeof chartSetupWriteSchema>>;

export const chartLayoutWriteSchema = writeSchema.extend({
  /** One line with something to see in it. */
  name: z.string().trim().min(1).max(CHART_LAYOUT_NAME_CHARS)
    .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u)
    .regex(/[^\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u)
    .refine(storable),
  settings: chartSettingsSchema.optional(),
});
export type ChartLayoutWrite = Readonly<z.infer<typeof chartLayoutWriteSchema>>;

export const chartLayoutRemoveSchema = writeSchema;

export const chartDrawingsWriteSchema = writeSchema.extend({
  coin: chartCoinSchema,
  /** New drawings, and changed ones under the id they had. */
  put: z.array(drawingSchema.refine((drawing) => fits(drawing, CHART_DRAWING_BYTES) && storableDeep(drawing)))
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
