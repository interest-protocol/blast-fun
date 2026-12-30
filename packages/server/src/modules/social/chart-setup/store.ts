import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  CHART_DRAWINGS_MAX_BYTES,
  CHART_DRAWINGS_PER_COIN,
  CHART_LAYOUTS_MAX,
  chartSettingsSchema,
  type ChartDrawingsWrite,
  type ChartLayoutWrite,
  type ChartSettingChanges,
  type ChartSettings,
  type ChartSetup,
  type ChartSetupWrite,
  type StoredChartDrawing,
} from "@blast/core/modules/social/contracts/chart-setup.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { lockSocialAccount } from "../accounts/lookup.ts";
import { socialInput } from "../route-kit/validation.ts";

type Social = ModuleTransaction<"social">;
type Written<Body> = Omit<Body, "owner">;

/** One statement, so the layout that is on is always among the layouts. */
const READ_SETUP = `
  SELECT s.settings, s.layout_id,
    (SELECT json_agg(json_build_object('layout_id', l.layout_id, 'name', l.name, 'settings', l.settings) ORDER BY l.created_at, l.layout_id)
      FROM social_chart_layouts l WHERE l.account_id = $1) AS layouts,
    (SELECT json_agg(d.drawing ORDER BY d.drawn) FROM social_chart_drawings d WHERE d.account_id = $1 AND d.coin_key = $2) AS drawings
  FROM (SELECT $1::uuid AS account_id) a LEFT JOIN social_chart_setups s USING (account_id)`;

export async function readChartSetup(db: ReadableDatabase, accountId: string, coin: string | null): Promise<ChartSetup> {
  const row = (await db.read<{
    settings: ChartSettings | null;
    layout_id: string | null;
    layouts: ChartSetup["layouts"] | null;
    drawings: StoredChartDrawing[] | null;
  }>(READ_SETUP, [accountId, coin])).rows[0]!;
  return {
    owner: accountId,
    saved: row.settings !== null,
    layout_id: row.layout_id,
    settings: row.settings ?? {},
    layouts: row.layouts ?? [],
    ...(coin === null ? {} : { drawings: row.drawings ?? [] }),
  };
}

function changed(settings: ChartSettings, changes: ChartSettingChanges): ChartSettings {
  const next: Record<string, string> = { ...settings };
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) delete next[name];
    else next[name] = value;
  }
  // The limit is on what is kept, not on one change.
  return socialInput(chartSettingsSchema, next);
}

const turnOn = (social: Social, accountId: string, layoutId: string | null) => social.write("social_chart_setups",
  `INSERT INTO social_chart_setups (account_id, layout_id) VALUES ($1, $2)
   ON CONFLICT (account_id) DO UPDATE SET layout_id = EXCLUDED.layout_id`, [accountId, layoutId]);

export async function saveChartSetup(social: Social, accountId: string, { layout_id: layoutId, settings: changes }: Written<ChartSetupWrite>): Promise<void> {
  await lockSocialAccount(social, accountId);
  if (layoutId !== null) {
    const layout = (await social.read<{ settings: ChartSettings }>(
      "SELECT settings FROM social_chart_layouts WHERE account_id = $1 AND layout_id = $2", [accountId, layoutId])).rows[0];
    if (!layout) throw new SocialRouteError("not_found");
    if (changes) {
      await social.write("social_chart_layouts", "UPDATE social_chart_layouts SET settings = $3 WHERE account_id = $1 AND layout_id = $2",
        [accountId, layoutId, JSON.stringify(changed(layout.settings, changes))]);
    }
  }
  await turnOn(social, accountId, layoutId);
  if (layoutId === null && changes) {
    const { settings } = (await social.read<{ settings: ChartSettings }>(
      "SELECT settings FROM social_chart_setups WHERE account_id = $1", [accountId])).rows[0]!;
    await social.write("social_chart_setups", "UPDATE social_chart_setups SET settings = $2 WHERE account_id = $1",
      [accountId, JSON.stringify(changed(settings, changes))]);
  }
}

export async function saveChartLayout(social: Social, accountId: string, layoutId: string, { name, settings }: Written<ChartLayoutWrite>): Promise<void> {
  await lockSocialAccount(social, accountId);
  if (!settings) {
    const renamed = await social.write("social_chart_layouts",
      "UPDATE social_chart_layouts SET name = $3 WHERE account_id = $1 AND layout_id = $2", [accountId, layoutId, name]);
    if (!renamed.rowCount) throw new SocialRouteError("not_found");
    return;
  }
  await social.write("social_chart_layouts",
    `INSERT INTO social_chart_layouts (account_id, layout_id, name, settings) VALUES ($1, $2, $3, $4)
     ON CONFLICT (account_id, layout_id) DO UPDATE SET name = EXCLUDED.name, settings = EXCLUDED.settings`,
    [accountId, layoutId, name, JSON.stringify(settings)]);
  const { kept } = (await social.read<{ kept: number }>(
    "SELECT count(*)::int AS kept FROM social_chart_layouts WHERE account_id = $1", [accountId])).rows[0]!;
  if (kept > CHART_LAYOUTS_MAX) throw new SocialRouteError("chart_layout_limit");
  await turnOn(social, accountId, layoutId);
}

export async function removeChartLayout(social: Social, accountId: string, layoutId: string): Promise<void> {
  await lockSocialAccount(social, accountId);
  await social.write("social_chart_layouts", "DELETE FROM social_chart_layouts WHERE account_id = $1 AND layout_id = $2", [accountId, layoutId]);
}

export async function saveChartDrawings(social: Social, accountId: string, { coin, put, remove }: Written<ChartDrawingsWrite>): Promise<void> {
  await lockSocialAccount(social, accountId);
  if (remove?.length) {
    await social.write("social_chart_drawings",
      "DELETE FROM social_chart_drawings WHERE account_id = $1 AND coin_key = $2 AND drawing_id = ANY($3::text[])", [accountId, coin, remove]);
  }
  if (!put?.length) return;
  await social.write("social_chart_drawings",
    `INSERT INTO social_chart_drawings (account_id, coin_key, drawing_id, drawing)
     SELECT $1, $2, drawing ->> 'id', drawing FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS sent (drawing, place) ORDER BY place
     ON CONFLICT (account_id, coin_key, drawing_id) DO UPDATE SET drawing = EXCLUDED.drawing`,
    [accountId, coin, JSON.stringify(put)]);
  const kept = (await social.read<{ on_coin: number; bytes: number }>(
    `SELECT (count(*) FILTER (WHERE coin_key = $2))::int AS on_coin, sum(bytes)::int AS bytes
     FROM social_chart_drawings WHERE account_id = $1`, [accountId, coin])).rows[0]!;
  if (kept.on_coin > CHART_DRAWINGS_PER_COIN || kept.bytes > CHART_DRAWINGS_MAX_BYTES) throw new SocialRouteError("chart_drawing_limit");
}
