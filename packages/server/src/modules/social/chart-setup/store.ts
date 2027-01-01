import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  CHART_COIN_DRAWINGS_BYTES,
  CHART_DRAWINGS_BYTES,
  CHART_DRAWINGS_PER_COIN,
  CHART_LAYOUTS_MAX,
  chartSettingsSchema,
  type ChartDrawingsWrite,
  type ChartLayoutWrite,
  type ChartSettingChanges,
  type ChartSettings,
  type ChartSetup,
  type ChartSetupWrite,
  type ChartWrite,
} from "@blast/core/modules/social/contracts/chart-setup.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { lockSocialAccount } from "../accounts/lookup.ts";
import { socialInput } from "../route-kit/validation.ts";

type Social = ModuleTransaction<"social">;

/** One statement, so the revision is that of everything read with it. */
const READ_SETUP = `
  SELECT COALESCE(s.generation, 0) AS generation, COALESCE(s.revision, 0) AS revision, COALESCE(s.settings, '{}') AS settings, s.layout_id,
    COALESCE((SELECT json_agg(json_build_object('layout_id', l.layout_id, 'name', l.name, 'settings', l.settings) ORDER BY l.created_at, l.layout_id)
      FROM social_chart_layouts l WHERE l.account_id = $1), '[]') AS layouts,
    COALESCE((SELECT json_agg(d.drawing ORDER BY d.drawn)
      FROM social_chart_drawings d WHERE d.account_id = $1 AND d.coin_key = $2), '[]') AS drawings
  FROM (SELECT $1::uuid AS account_id) a LEFT JOIN social_chart_setups s USING (account_id)`;

export async function readChartSetup(db: ReadableDatabase, accountId: string, coin: string | null): Promise<ChartSetup> {
  const { drawings, revision, ...setup } = (await db.read<Required<Omit<ChartSetup, "owner" | "revision">> & { revision: string }>(
    READ_SETUP, [accountId, coin])).rows[0]!;
  return { owner: accountId, revision: Number(revision), ...setup, ...(coin === null ? {} : { drawings }) };
}

/** Takes the write's place after the revision it names, or refuses it. The rest of the transaction may still give it back. */
export async function startChartWrite(social: Social, accountId: string, { generation, revision }: ChartWrite): Promise<void> {
  if (!await lockSocialAccount(social, accountId)) throw new SocialRouteError("account_required");
  await social.write("social_chart_setups", "INSERT INTO social_chart_setups (account_id) VALUES ($1) ON CONFLICT DO NOTHING", [accountId]);
  const { rowCount } = await social.write("social_chart_setups",
    "UPDATE social_chart_setups SET revision = revision + 1 WHERE account_id = $1 AND generation = $2::bigint AND revision = $3::bigint", [accountId, generation, revision]);
  if (!rowCount) throw new SocialRouteError("chart_setup_changed");
}

/** The limits are on what is kept, not on one change. */
const changed = (kept: ChartSettings, changes: ChartSettingChanges): string =>
  JSON.stringify(socialInput(chartSettingsSchema, Object.fromEntries(Object.entries({ ...kept, ...changes }).filter(([, value]) => value !== null))));

export async function saveChartSetup(social: Social, accountId: string, { layout_id: layoutId, settings: changes }: ChartSetupWrite): Promise<void> {
  const { rows: [on] } = await social.read<{ settings: ChartSettings }>(layoutId === null
    ? "SELECT settings FROM social_chart_setups WHERE account_id = $1"
    : "SELECT settings FROM social_chart_layouts WHERE account_id = $1 AND layout_id = $2", layoutId === null ? [accountId] : [accountId, layoutId]);
  if (!on) throw new SocialRouteError("not_found");
  await social.write("social_chart_setups", "UPDATE social_chart_setups SET layout_id = $2 WHERE account_id = $1", [accountId, layoutId]);
  if (!changes) return;
  const settings = changed(on.settings, changes);
  if (layoutId === null) await social.write("social_chart_setups", "UPDATE social_chart_setups SET settings = $2 WHERE account_id = $1", [accountId, settings]);
  else await social.write("social_chart_layouts", "UPDATE social_chart_layouts SET settings = $3 WHERE account_id = $1 AND layout_id = $2", [accountId, layoutId, settings]);
}

export async function saveChartLayout(social: Social, accountId: string, layoutId: string, { name, settings }: ChartLayoutWrite): Promise<void> {
  if (!settings) {
    const { rowCount } = await social.write("social_chart_layouts",
      "UPDATE social_chart_layouts SET name = $3 WHERE account_id = $1 AND layout_id = $2", [accountId, layoutId, name]);
    if (!rowCount) throw new SocialRouteError("not_found");
    return;
  }
  await social.write("social_chart_layouts",
    `INSERT INTO social_chart_layouts (account_id, layout_id, name, settings) VALUES ($1, $2, $3, $4)
     ON CONFLICT (account_id, layout_id) DO UPDATE SET name = EXCLUDED.name, settings = EXCLUDED.settings`,
    [accountId, layoutId, name, JSON.stringify(settings)]);
  const { rows: [layouts] } = await social.read<{ kept: number }>(
    "SELECT count(*)::int AS kept FROM social_chart_layouts WHERE account_id = $1", [accountId]);
  if (layouts!.kept > CHART_LAYOUTS_MAX) throw new SocialRouteError("chart_layout_limit");
  await social.write("social_chart_setups", "UPDATE social_chart_setups SET layout_id = $2 WHERE account_id = $1", [accountId, layoutId]);
}

export async function removeChartLayout(social: Social, accountId: string, layoutId: string): Promise<void> {
  await social.write("social_chart_layouts", "DELETE FROM social_chart_layouts WHERE account_id = $1 AND layout_id = $2", [accountId, layoutId]);
}

export async function saveChartDrawings(social: Social, accountId: string, { coin, put, remove }: ChartDrawingsWrite): Promise<void> {
  if (remove?.length) {
    await social.write("social_chart_drawings",
      "DELETE FROM social_chart_drawings WHERE account_id = $1 AND coin_key = $2 AND drawing_id = ANY($3)", [accountId, coin, remove]);
  }
  if (!put?.length) return;
  await social.write("social_chart_drawings",
    `INSERT INTO social_chart_drawings (account_id, coin_key, drawing_id, drawing)
     SELECT $1, $2, drawing ->> 'id', drawing FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS sent (drawing, place) ORDER BY place
     ON CONFLICT (account_id, coin_key, drawing_id) DO UPDATE SET drawing = EXCLUDED.drawing`, [accountId, coin, JSON.stringify(put)]);
  const { rows: [kept] } = await social.read<{ on_coin: number; coin_bytes: number; bytes: number }>(
    `SELECT (count(*) FILTER (WHERE coin_key = $2))::int AS on_coin, (sum(bytes) FILTER (WHERE coin_key = $2))::int AS coin_bytes,
       sum(bytes)::int AS bytes
     FROM social_chart_drawings WHERE account_id = $1`, [accountId, coin]);
  if (kept!.on_coin > CHART_DRAWINGS_PER_COIN || kept!.coin_bytes > CHART_COIN_DRAWINGS_BYTES || kept!.bytes > CHART_DRAWINGS_BYTES) {
    throw new SocialRouteError("chart_drawing_limit");
  }
}
