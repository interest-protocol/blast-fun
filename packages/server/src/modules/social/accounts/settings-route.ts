import { timed } from "@blast/core/lib/metrics.ts";
import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { SocialPrivacy } from "@blast/core/modules/social/contracts/me.ts";
import {
  socialSettingsRequestSchema,
  SOCIAL_SETTINGS_READ_ROUTE,
  SOCIAL_SETTINGS_ROUTE,
  type NotificationPreferences,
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
};

const SETTINGS_COLUMNS = `
    a.privacy,
    floor(extract(epoch FROM a.sharing_since) * 1000)::bigint AS sharing_since_ms,
    a.commit_too_coin_type,
    a.portfolio_public,
    a.explorer,
    a.sound,
    a.blast_mode_confirm_actions`;

/**
 * One statement. `$2` is the explorer, `$3` the sound switch, `$4` the Blast
 * mode confirmation (each null: unchanged; so a sound choice, once made, is
 * never reset to "no choice"). `$5` says whether the hold's pay coin changes,
 * to `$6` (null is each sale's own coin). Every account is public (0211), so
 * nothing here changes privacy. `RETURNING` gives the new values.
 */
const UPDATE_SETTINGS = `
  UPDATE social_accounts AS a SET
    explorer = COALESCE($2::text, a.explorer),
    sound = COALESCE($3::boolean, a.sound),
    blast_mode_confirm_actions = COALESCE($4::boolean, a.blast_mode_confirm_actions),
    commit_too_coin_type = CASE WHEN $5::boolean THEN $6::text ELSE a.commit_too_coin_type END
  WHERE a.account_id = $1
  RETURNING ${SETTINGS_COLUMNS}`;

const READ_SETTINGS = `SELECT ${SETTINGS_COLUMNS} FROM social_accounts a WHERE a.account_id = $1`;

function settingsOf(row: SettingsRow, notifications: NotificationPreferences): SocialSettingsResponse {
  return {
    privacy: row.privacy,
    sharing_since_ms: row.sharing_since_ms === null ? null : Number(row.sharing_since_ms),
    commit_too_coin_type: row.commit_too_coin_type,
    public_portfolio: row.portfolio_public === true,
    explorer: row.explorer,
    sound: row.sound === null ? null : row.sound === true,
    blast_mode_confirm_actions: row.blast_mode_confirm_actions === true,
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
        const accountId = context.account!.account_id;
        const changesAccount =
          body.commit_too_coin_type !== undefined ||
          body.explorer !== undefined ||
          body.sound !== undefined ||
          body.blast_mode_confirm_actions !== undefined;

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
          notifications && "notifications",
        ].filter(Boolean).join(",") || "none" });
        return context.json(settings);
      },
    ),
  });
}
