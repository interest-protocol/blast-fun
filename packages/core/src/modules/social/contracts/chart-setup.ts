import { normalizeStructTag } from "@mysten/sui/utils";
import { z } from "zod";

import { COIN_TYPE_WITH_GENERICS } from "@blast/core/lib/sui/ids.ts";
import { socialCountSchema, socialRequestIdSchema, socialUuidSchema } from "./primitives.ts";

/**
 * The coin chart's setup, kept on the account so it is the same on every device (Jose, 2026-12-30): its settings, the
 * layouts the reader named, and their drawings on each coin. A visitor's setup stays on the device.
 *
 * - `GET CHART_SETUP_PATH` answers all of it, with one coin's drawings when `?coin=` names the coin.
 * - `PUT CHART_SETUP_PATH` names the layout the chart is on (null: none), turns it on, and saves the settings that changed
 *   into it.
 * - `PUT CHART_LAYOUT_PATH` with `settings` saves a layout and turns it on; without, it renames one.
 * - `DELETE CHART_LAYOUT_PATH` removes one. The chart then has no named layout on, if it was that one.
 * - `PUT CHART_DRAWINGS_PATH` adds, replaces and removes single drawings of one coin. Drawings belong to the coin, not to
 *   a layout.
 *
 * The server numbers the writes. `revision` counts the accepted ones, over everything the account keeps here, and a write
 * names the revision it follows: 0 before the first. An accepted write answers 204 and the revision is one higher. Any
 * other number is refused with `chart_setup_changed`, and a refused write saved nothing. So a write takes effect at most
 * once, however often or late its copies arrive, and never on top of a change the page has not seen.
 *
 * - The page sends one write at a time, and repeats it as it was until it is answered with 204 or a refusal. 429, 503 and
 *   the like are no answer. Nor does a read settle it: while the revision is still the one the write names, a delayed copy
 *   can yet be accepted.
 * - On `chart_setup_changed` it reads the setup again. If that was the answer to every copy it sent, the change was not
 *   saved, and the page may make it again on what it read. It never puts back a drawing or layout removed meanwhile.
 * - If an earlier copy got no answer and the change is not in what it read, the page drops the change. It was never saved,
 *   or it was saved and another device undid it, and nothing tells which. The harm is small: when an answer was lost and
 *   another device saved in between, the reader may see one change gone and make it again. The other guess would bring
 *   back what they had deleted.
 * - `generation` changes when the account is erased. If the person signs up again it has the same `owner`, so a page that
 *   reads another `owner` or `generation` drops its copy and everything it had waiting.
 * - The page hands up only what was set up while signed out, and its settings only to an account with none and no layouts.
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
/**
 * Bytes of JSON in UTF-8: one set of settings, one drawing, one coin's drawings, and all of an account's drawings. The last
 * two are counted as PostgreSQL writes JSON, with a space after each colon and comma.
 */
export const CHART_SETTINGS_BYTES = 16_000;
export const CHART_DRAWING_BYTES = 16_000;
export const CHART_COIN_DRAWINGS_BYTES = 256_000;
export const CHART_DRAWINGS_BYTES = 2_000_000;
/** One write. A device that hands up more drawings than fit sends them in several. */
export const CHART_SETUP_BODY_BYTES = 64 * 1_024;

const fits = (value: unknown, bytes: number) => new TextEncoder().encode(JSON.stringify(value)).length <= bytes;

/** PostgreSQL stores neither a NUL nor half of a surrogate pair. */
const storable = (text: string) => !text.includes("\0") && text.isWellFormed();
const storableDeep = (value: unknown, depth = 0): boolean => {
  if (typeof value === "string") return storable(value);
  // 1e400 is read as Infinity and would be kept as null.
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || value === null) return true;
  return depth < 16 && Object.entries(value).every(([key, child]) => key !== "__proto__" && storable(key) && storableDeep(child, depth + 1));
};
/** Checked as it was sent: Zod leaves a `__proto__` out without a word. */
const storableInput = z.unknown().refine((value) => storableDeep(value));

const settingNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
const settingsFit = (settings: object) => Object.keys(settings).length <= CHART_SETTINGS_MAX && fits(settings, CHART_SETTINGS_BYTES);

/** By name, as the page keeps them on the device: `style`, `indicators`, `phone-indicators`. */
export const chartSettingsSchema = storableInput.pipe(z.record(settingNameSchema, z.string()).refine(settingsFit));
export type ChartSettings = Readonly<z.infer<typeof chartSettingsSchema>>;
/** Only the settings that changed; null forgets one. */
const settingChangesSchema = storableInput.pipe(z.record(settingNameSchema, z.string().nullable()).refine(settingsFit));
export type ChartSettingChanges = Readonly<z.infer<typeof settingChangesSchema>>;

/** The coin's type in any spelling; its drawings are kept under the full one. Like any coin that does not exist, a made-up type argument is only a key. */
export const chartCoinSchema = z.string().max(512).transform((coin, context) => {
  try {
    return normalizeStructTag(coin);
  } catch {
    context.addIssue({ code: "custom", message: "Not a coin type" });
    return z.NEVER;
  }
}).pipe(z.string().max(512).regex(COIN_TYPE_WITH_GENERICS).regex(/^[\w:<>,]+$/));
const drawingIdSchema = z.string().min(1).max(64).refine(storable);

/** What every drawing has. The page adds what its tool needs, and that comes back as it was sent. */
const drawingSchema = z.looseObject({ id: drawingIdSchema, tool: z.string().min(1).max(40), points: z.array(z.unknown()) });
export type StoredChartDrawing = Readonly<z.infer<typeof drawingSchema>>;

const writeSchema = z.strictObject({
  owner: socialUuidSchema,
  generation: socialCountSchema,
  revision: socialCountSchema,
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
    .regex(/[^\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u)
    .refine(storable),
  settings: chartSettingsSchema.optional(),
});
export type ChartLayoutWrite = Readonly<z.infer<typeof chartLayoutWriteSchema>>;

export const chartLayoutRemoveSchema = writeSchema;

export const chartDrawingsWriteSchema = writeSchema.extend({
  coin: chartCoinSchema,
  /** New drawings, and changed ones under the id they had. */
  put: z.array(storableInput.pipe(drawingSchema.refine((drawing) => fits(drawing, CHART_DRAWING_BYTES))))
    .max(CHART_DRAWINGS_PER_COIN)
    .refine((drawings) => new Set(drawings.map(({ id }) => id)).size === drawings.length)
    .optional(),
  remove: z.array(drawingIdSchema).max(CHART_DRAWINGS_PER_COIN).optional(),
});
export type ChartDrawingsWrite = Readonly<z.infer<typeof chartDrawingsWriteSchema>>;

export const chartSetupSchema = z.object({
  owner: socialUuidSchema,
  generation: socialCountSchema,
  revision: socialCountSchema,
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
