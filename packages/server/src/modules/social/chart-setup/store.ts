import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  CHART_CLOCK_AHEAD_MS,
  CHART_COIN_DRAWINGS_BYTES,
  CHART_DRAWINGS_BYTES,
  CHART_DRAWINGS_EVER,
  CHART_DRAWINGS_PER_COIN,
  CHART_LAYOUTS_EVER,
  CHART_LAYOUTS_MAX,
  CHART_SETTINGS_MAX,
  chartSettingsSchema,
  type ChartDrawingsWrite,
  type ChartLayoutWrite,
  type ChartSettingChanges,
  type ChartSettings,
  type ChartSetup,
  type ChartSetupWrite,
  type ChartWrite,
  type StoredChartDrawing,
} from "@blast/core/modules/social/contracts/chart-setup.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { lockSocialAccount } from "../accounts/lookup.ts";
import { socialInput } from "../route-kit/validation.ts";

type Social = ModuleTransaction<"social">;
/** Each setting with the time of its last change; a null value was forgotten then. */
type KeptSettings = Readonly<Record<string, Readonly<{ value: string | null; at: number }>>>;

/** One statement, so the layout that is on is always among the layouts. */
const READ_SETUP = `
  SELECT s.settings, s.layout_id, s.layout_at_ms IS NOT NULL AS saved, floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS now_ms,
    (SELECT json_agg(json_build_object('layout_id', l.layout_id, 'name', l.name, 'settings', l.settings) ORDER BY l.created_at, l.layout_id)
      FROM social_chart_layouts l WHERE l.account_id = $1 AND l.settings IS NOT NULL) AS layouts,
    (SELECT json_agg(d.drawing ORDER BY d.drawn)
      FROM social_chart_drawings d WHERE d.account_id = $1 AND d.coin_key = $2 AND d.drawing IS NOT NULL) AS drawings
  FROM (SELECT $1::uuid AS account_id) a LEFT JOIN social_chart_setups s USING (account_id)`;

const shown = (kept: KeptSettings): ChartSettings =>
  Object.fromEntries(Object.entries(kept).flatMap(([name, { value }]) => value === null ? [] : [[name, value]]));

export async function readChartSetup(db: ReadableDatabase, accountId: string, coin: string | null): Promise<ChartSetup> {
  const row = (await db.read<{
    settings: KeptSettings | null;
    layout_id: string | null;
    saved: boolean;
    now_ms: string;
    layouts: { layout_id: string; name: string; settings: KeptSettings }[] | null;
    drawings: StoredChartDrawing[] | null;
  }>(READ_SETUP, [accountId, coin])).rows[0]!;
  return {
    owner: accountId,
    now_ms: Number(row.now_ms),
    saved: row.saved,
    layout_id: row.layout_id,
    settings: shown(row.settings ?? {}),
    layouts: (row.layouts ?? []).map((layout) => ({ ...layout, settings: shown(layout.settings) })),
    ...(coin === null ? {} : { drawings: row.drawings ?? [] }),
  };
}

/** Locks the account for one write, and refuses a time that cannot be right or that is before the account was erased. */
export async function startChartWrite(social: Social, accountId: string, { at }: ChartWrite): Promise<void> {
  await lockSocialAccount(social, accountId);
  const { rows } = await social.read(
    `SELECT 1 FROM social_accounts a LEFT JOIN social_chart_setups s USING (account_id)
     WHERE a.account_id = $1 AND $2::bigint > COALESCE(s.erased_at_ms, 0)
       AND $2::bigint <= extract(epoch FROM clock_timestamp()) * 1000 + $3`, [accountId, at, CHART_CLOCK_AHEAD_MS]);
  if (!rows.length) throw new SocialRouteError("chart_time_invalid");
}

/** The settings as they are kept, once these changes are in, as JSON. */
function changed(kept: KeptSettings, changes: ChartSettingChanges, at: number): string {
  const next = new Map(Object.entries(kept));
  for (const [name, value] of Object.entries(changes)) {
    if ((next.get(name)?.at ?? -1) < at) next.set(name, { value, at });
  }
  const settings = Object.fromEntries(next);
  // The limits are on what is kept, not on one change.
  if (next.size > CHART_SETTINGS_MAX) throw new SocialRouteError("invalid_request");
  socialInput(chartSettingsSchema, shown(settings));
  return JSON.stringify(settings);
}

const turnOn = (social: Social, accountId: string, layoutId: string | null, at: number) => social.write("social_chart_setups",
  `INSERT INTO social_chart_setups AS s (account_id, layout_id, layout_at_ms) VALUES ($1, $2, $3)
   ON CONFLICT (account_id) DO UPDATE SET layout_id = EXCLUDED.layout_id, layout_at_ms = EXCLUDED.layout_at_ms
   WHERE COALESCE(s.layout_at_ms, -1) < EXCLUDED.layout_at_ms`, [accountId, layoutId, at]);

/** Null for a layout that was removed; undefined for one that never was. */
async function layoutSettings(social: Social, accountId: string, layoutId: string): Promise<KeptSettings | null | undefined> {
  return (await social.read<{ settings: KeptSettings | null }>(
    "SELECT settings FROM social_chart_layouts WHERE account_id = $1 AND layout_id = $2", [accountId, layoutId])).rows[0]?.settings;
}

const writeLayoutSettings = (social: Social, accountId: string, layoutId: string, settings: string) => social.write("social_chart_layouts",
  "UPDATE social_chart_layouts SET settings = $3 WHERE account_id = $1 AND layout_id = $2", [accountId, layoutId, settings]);

async function assertLayoutRoom(social: Social, accountId: string): Promise<void> {
  const { rows: [layouts] } = await social.read<{ kept: number; ever: number }>(
    "SELECT count(settings)::int AS kept, count(*)::int AS ever FROM social_chart_layouts WHERE account_id = $1", [accountId]);
  if (layouts!.kept > CHART_LAYOUTS_MAX || layouts!.ever > CHART_LAYOUTS_EVER) throw new SocialRouteError("chart_layout_limit");
}

export async function saveChartSetup(social: Social, accountId: string, { layout_id: layoutId, settings: changes, at }: ChartSetupWrite): Promise<void> {
  if (layoutId !== null) {
    const kept = await layoutSettings(social, accountId, layoutId);
    if (!kept) throw new SocialRouteError("not_found");
    if (changes) await writeLayoutSettings(social, accountId, layoutId, changed(kept, changes, at));
  }
  await turnOn(social, accountId, layoutId, at);
  if (layoutId === null && changes) {
    const { settings } = (await social.read<{ settings: KeptSettings }>(
      "SELECT settings FROM social_chart_setups WHERE account_id = $1", [accountId])).rows[0]!;
    await social.write("social_chart_setups", "UPDATE social_chart_setups SET settings = $2 WHERE account_id = $1",
      [accountId, changed(settings, changes, at)]);
  }
}

export async function saveChartLayout(social: Social, accountId: string, layoutId: string, { name, settings, at }: ChartLayoutWrite): Promise<void> {
  const kept = await layoutSettings(social, accountId, layoutId);
  if (kept === null || (!kept && !settings)) throw new SocialRouteError("not_found");
  if (kept) {
    await social.write("social_chart_layouts",
      `UPDATE social_chart_layouts SET name = $3, named_at_ms = $4 WHERE account_id = $1 AND layout_id = $2 AND named_at_ms < $4`,
      [accountId, layoutId, name, at]);
    if (settings) await writeLayoutSettings(social, accountId, layoutId, changed(kept, settings, at));
  } else {
    await social.write("social_chart_layouts",
      "INSERT INTO social_chart_layouts (account_id, layout_id, name, named_at_ms, settings) VALUES ($1, $2, $3, $4, $5)",
      [accountId, layoutId, name, at, changed({}, settings!, at)]);
    await assertLayoutRoom(social, accountId);
  }
  if (settings) await turnOn(social, accountId, layoutId, at);
}

export async function removeChartLayout(social: Social, accountId: string, layoutId: string, at: number): Promise<void> {
  await social.write("social_chart_setups", "UPDATE social_chart_setups SET layout_id = NULL WHERE account_id = $1 AND layout_id = $2", [accountId, layoutId]);
  await social.write("social_chart_layouts",
    `INSERT INTO social_chart_layouts (account_id, layout_id, named_at_ms) VALUES ($1, $2, $3)
     ON CONFLICT (account_id, layout_id) DO UPDATE SET name = NULL, settings = NULL`, [accountId, layoutId, at]);
  await assertLayoutRoom(social, accountId);
}

export async function saveChartDrawings(social: Social, accountId: string, { coin, put, remove, at }: ChartDrawingsWrite): Promise<void> {
  // One not seen yet is removed too: its own save may still be on the way.
  if (remove?.length) {
    await social.write("social_chart_drawings",
      `INSERT INTO social_chart_drawings (account_id, coin_key, drawing_id, drawing_at_ms) SELECT DISTINCT $1::uuid, $2, id, $4::bigint FROM unnest($3::text[]) id
       ON CONFLICT (account_id, coin_key, drawing_id) DO UPDATE SET drawing = NULL`, [accountId, coin, remove, at]);
  }
  if (put?.length) {
    await social.write("social_chart_drawings",
      `INSERT INTO social_chart_drawings AS d (account_id, coin_key, drawing_id, drawing, drawing_at_ms)
       SELECT $1, $2, drawing ->> 'id', drawing, $4 FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS sent (drawing, place) ORDER BY place
       ON CONFLICT (account_id, coin_key, drawing_id) DO UPDATE SET drawing = EXCLUDED.drawing, drawing_at_ms = EXCLUDED.drawing_at_ms
       WHERE d.drawing IS NOT NULL AND d.drawing_at_ms < EXCLUDED.drawing_at_ms`,
      [accountId, coin, JSON.stringify(put), at]);
  }
  const { rows: [kept] } = await social.read<{ on_coin: number; coin_bytes: number; bytes: number; ever: number }>(
    `SELECT (count(drawing) FILTER (WHERE coin_key = $2))::int AS on_coin, (sum(bytes) FILTER (WHERE coin_key = $2))::int AS coin_bytes,
       sum(bytes)::int AS bytes, count(*)::int AS ever
     FROM social_chart_drawings WHERE account_id = $1`, [accountId, coin]);
  if (kept!.on_coin > CHART_DRAWINGS_PER_COIN || kept!.coin_bytes > CHART_COIN_DRAWINGS_BYTES
    || kept!.bytes > CHART_DRAWINGS_BYTES || kept!.ever > CHART_DRAWINGS_EVER) throw new SocialRouteError("chart_drawing_limit");
}
