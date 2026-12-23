import { timed } from "@blast/core/lib/metrics.ts";
import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SocialPrivacy } from "@blast/core/modules/social/contracts/me.ts";
import {
  socialSettingsRequestSchema,
  SOCIAL_SETTINGS_READ_ROUTE,
  SOCIAL_SETTINGS_ROUTE,
  type NotificationPreferences,
  type ShellChoices,
  type ShellTheme,
  type SocialExplorer,
  type SocialSettingsResponse,
} from "@blast/core/modules/social/contracts/settings.ts";
import {
  readAccountNotificationPreferences,
  writeNotificationPreferences,
} from "@blast/server/modules/social/notification-preferences/index.ts";
import { readSocialJsonWithSchema, type SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

type SettingsRow = {
  privacy: SocialPrivacy;
  sharing_since_ms: string | null;
  commit_too_coin_type: string | null;
  portfolio_public: boolean;
  explorer: SocialExplorer;
  /** Null while the account has never chosen (0099). */
  sound: boolean | null;
  blast_mode_confirm_actions: boolean;
  withdrawal_undo: boolean;
  right_click_buy: boolean;
  /** Null in each: the account has never chosen this one, and the device keeps its own (0175). */
  shell_theme: ShellTheme | null;
  shell_rail_mini: boolean | null;
  shell_aside_collapsed: boolean | null;
  shell_amounts_hidden: boolean | null;
  shell_hide_small_balances: boolean | null;
  shell_recap_pinned: boolean | null;
  trade_presets_buy: string[] | null;
  trade_presets_sell: string[] | null;
};

const SETTINGS_COLUMNS = `
    a.privacy,
    floor(extract(epoch FROM a.sharing_since) * 1000)::bigint AS sharing_since_ms,
    a.commit_too_coin_type,
    a.portfolio_public,
    a.explorer,
    a.sound,
    a.blast_mode_confirm_actions,
    a.withdrawal_undo,
    a.right_click_buy,
    a.shell_theme,
    a.shell_rail_mini,
    a.shell_aside_collapsed,
    a.shell_amounts_hidden,
    a.shell_hide_small_balances,
    a.shell_recap_pinned,
    a.trade_presets_buy,
    a.trade_presets_sell`;

/**
 * One statement. `$2` is the explorer, `$3` the sound switch, `$4` the Blast
 * mode confirmation (each null: unchanged; so a sound choice, once made, is
 * never reset to "no choice"). `$5` says whether the hold's pay coin changes,
 * to `$6` (null is each sale's own coin). `$7` is the shell's look and layout
 * as JSON, `$8` and `$9` the preset amounts to buy and to sell with (each
 * null: unchanged); a shell change carries only the preferences that moved,
 * and the rest keep their value, chosen or still unchosen. `$10` is the
 * withdrawal Undo choice and `$11` the right-click buy (null keeps the
 * existing value). Every account is public (0211), so nothing here changes
 * privacy. `RETURNING` gives the new values.
 */
const UPDATE_SETTINGS = `
  UPDATE social_accounts AS a SET
    explorer = COALESCE($2::text, a.explorer),
    sound = COALESCE($3::boolean, a.sound),
    blast_mode_confirm_actions = COALESCE($4::boolean, a.blast_mode_confirm_actions),
    withdrawal_undo = COALESCE($10::boolean, a.withdrawal_undo),
    right_click_buy = COALESCE($11::boolean, a.right_click_buy),
    commit_too_coin_type = CASE WHEN $5::boolean THEN $6::text ELSE a.commit_too_coin_type END,
    shell_theme = COALESCE($7::jsonb ->> 'theme', a.shell_theme),
    shell_rail_mini = COALESCE(($7::jsonb -> 'rail_mini')::boolean, a.shell_rail_mini),
    shell_aside_collapsed = COALESCE(($7::jsonb -> 'aside_collapsed')::boolean, a.shell_aside_collapsed),
    shell_amounts_hidden = COALESCE(($7::jsonb -> 'amounts_hidden')::boolean, a.shell_amounts_hidden),
    shell_hide_small_balances = COALESCE(($7::jsonb -> 'hide_small_balances')::boolean, a.shell_hide_small_balances),
    shell_recap_pinned = COALESCE(($7::jsonb -> 'recap_pinned')::boolean, a.shell_recap_pinned),
    trade_presets_buy = COALESCE($8::text[], a.trade_presets_buy),
    trade_presets_sell = COALESCE($9::text[], a.trade_presets_sell)
  WHERE a.account_id = $1
  RETURNING ${SETTINGS_COLUMNS}`;

const READ_SETTINGS = `SELECT ${SETTINGS_COLUMNS} FROM social_accounts a WHERE a.account_id = $1`;

/** Only what this account has actually chosen; an unchosen preference is absent (0175). */
function shellChoicesOf(row: SettingsRow): ShellChoices {
  const chosen: Record<string, unknown> = {};
  if (row.shell_theme !== null) chosen.theme = row.shell_theme;
  if (row.shell_rail_mini !== null) chosen.rail_mini = row.shell_rail_mini;
  if (row.shell_aside_collapsed !== null) chosen.aside_collapsed = row.shell_aside_collapsed;
  if (row.shell_amounts_hidden !== null) chosen.amounts_hidden = row.shell_amounts_hidden;
  if (row.shell_hide_small_balances !== null) chosen.hide_small_balances = row.shell_hide_small_balances;
  if (row.shell_recap_pinned !== null) chosen.recap_pinned = row.shell_recap_pinned;
  return chosen as ShellChoices;
}

function settingsOf(row: SettingsRow, notifications: NotificationPreferences): SocialSettingsResponse {
  return {
    privacy: row.privacy,
    sharing_since_ms: row.sharing_since_ms === null ? null : Number(row.sharing_since_ms),
    commit_too_coin_type: row.commit_too_coin_type,
    public_portfolio: row.portfolio_public === true,
    explorer: row.explorer,
    sound: row.sound === null ? null : row.sound === true,
    blast_mode_confirm_actions: row.blast_mode_confirm_actions === true,
    withdrawal_undo: row.withdrawal_undo === true,
    right_click_buy: row.right_click_buy === true,
    shell: shellChoicesOf(row),
    // Both rows are written together, so one of them alone means the account has none.
    trade_presets: row.trade_presets_buy && row.trade_presets_sell
      ? { buy: row.trade_presets_buy, sell: row.trade_presets_sell }
      : null,
    notifications,
  };
}

async function readSettings(db: ReadableDatabase, accountId: string): Promise<SocialSettingsResponse> {
  const [result, notifications] = await Promise.all([
    db.read<SettingsRow>(READ_SETTINGS, [accountId]),
    readAccountNotificationPreferences(db, accountId),
  ]);
  const row = result.rows[0];
  if (!row) throw new Error("The settings read matched no account.");
  return settingsOf(row, notifications);
}

export type SocialSettingsRouteDependencies = Readonly<{
  kit: SocialRouteKit;
  /**
   * Standalone reads for `GET` (the primary in production, so a change is
   * read back at once). Without it the read runs in a kit transaction.
   */
  database?: () => ReadableDatabase;
}>;

/**
 * `GET` and `PUT /api/social/me/settings` (contract in
 * `contracts/settings.ts`), on the primary. Every account and portfolio is
 * public (0211); no setting here changes what others see.
 *
 * `PUT` order: kit (auth, `social_account_update`, account required), closed
 * body (`invalid_request`), then one transaction:
 * the account's row, then the
 * notification switches.
 */
export function createSocialSettingsRoute(dependencies: SocialSettingsRouteDependencies) {
  const { kit, database } = dependencies;
  return Object.freeze({
    GET: kit.route(
      { name: SOCIAL_SETTINGS_READ_ROUTE, auth: "account", account: "required", bucket: "social_me_read", cache: "private" },
      async (context) => {
        const accountId = context.account!.account_id;
        const settings = await timed("social.settings", () =>
          database
            ? readSettings(database(), accountId)
            : context.transaction((social) => readSettings(social, accountId), { label: "social.settings_read" }),
        { operation: "read" }, { sampleRate: 0.1 });
        return context.json(settings);
      },
    ),
    PUT: kit.route(
      { name: SOCIAL_SETTINGS_ROUTE, auth: "account", account: "required", bucket: "social_account_update", cache: "private" },
      async (context) => {
        const body = await readSocialJsonWithSchema(context.request, socialSettingsRequestSchema);
        const notifications = body.notifications ?? null;
        // An empty shell object changes nothing; `COALESCE` over its keys keeps every unnamed preference.
        const shell = body.shell && Object.keys(body.shell).length > 0 ? body.shell : null;
        const accountId = context.account!.account_id;
        const changesAccount =
          body.commit_too_coin_type !== undefined ||
          body.explorer !== undefined ||
          body.sound !== undefined ||
          body.blast_mode_confirm_actions !== undefined ||
          body.withdrawal_undo !== undefined ||
          body.right_click_buy !== undefined ||
          shell !== null ||
          body.trade_presets !== undefined;

        const settings = await timed("social.settings", () =>
          context.transaction(
            async (social: ModuleTransaction<"social">) => {
              let row: SettingsRow | undefined;
              if (changesAccount) {
                const result = await social.write<SettingsRow>("social_accounts", UPDATE_SETTINGS, [
                  accountId,
                  body.explorer ?? null,
                  body.sound ?? null,
                  body.blast_mode_confirm_actions ?? null,
                  body.commit_too_coin_type !== undefined,
                  body.commit_too_coin_type ?? null,
                  shell ? JSON.stringify(shell) : null,
                  body.trade_presets ? [...body.trade_presets.buy] : null,
                  body.trade_presets ? [...body.trade_presets.sell] : null,
                  body.withdrawal_undo ?? null,
                  body.right_click_buy ?? null,
                ]);
                row = result.rows[0];
              } else {
                row = (await social.read<SettingsRow>(READ_SETTINGS, [accountId])).rows[0];
              }
              if (!row) throw new Error("The settings update matched no account.");
              const switches =
                notifications && Object.keys(notifications).length > 0
                  ? await writeNotificationPreferences(social, accountId, notifications)
                  : await readAccountNotificationPreferences(social, accountId);
              return settingsOf(row, switches);
            },
            { label: "social.settings" },
          ),
        { operation: "write", fields: [
          body.commit_too_coin_type !== undefined && "coin",
          body.explorer !== undefined && "explorer",
          body.sound !== undefined && "sound",
          body.blast_mode_confirm_actions !== undefined && "blast_mode_confirm_actions",
          body.withdrawal_undo !== undefined && "withdrawal_undo",
          body.right_click_buy !== undefined && "right_click_buy",
          shell && "shell",
          body.trade_presets !== undefined && "trade_presets",
          notifications && "notifications",
        ].filter(Boolean).join(",") || "none" });
        return context.json(settings);
      },
    ),
  });
}
