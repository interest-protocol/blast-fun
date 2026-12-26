import { z } from "zod";
import { socialInput } from "@blast/server/modules/social/route-kit/validation.ts";
import { timed } from "@blast/core/lib/metrics.ts";
import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { BlockedTermFinder } from "@blast/server/modules/social/accounts/creation.ts";
import { blockedTerm } from "@blast/server/modules/social/accounts/creation.ts";
import { callsignUnavailableReason, callsignRefusal, insertRefusal } from "@blast/server/modules/social/accounts/creation.ts";
import { isSocialCallsign, normalizeSocialCallsign, SOCIAL_DISPLAY_NAME_MAX_CODE_POINTS } from "@blast/core/modules/social/contracts/accounts.ts";
import {
  PROFILE_COVER_WIDTH,
  PROFILE_COVER_HEIGHT,
  SOCIAL_PROFILE_COVER_ROUTE,
  PROFILE_PICTURE_MAX_BYTES,
  socialProfileEditRequestSchema,
  SOCIAL_PROFILE_EDIT_READ_ROUTE,
  SOCIAL_PROFILE_EDIT_ROUTE,
  SOCIAL_PROFILE_PICTURE_ROUTE,
  type ProfilePictureChoice,
  type SocialProfileEdit,
} from "@blast/core/modules/social/contracts/profile-page.ts";
import { profileLinksEditSchema, type ProfileLinks } from "@blast/core/modules/social/contracts/profile-links.ts";
import { normalizeProfileBio, profileBioRequested, profileCoverRequested, profileHideXRequested, profileLinksRequested } from "@blast/core/modules/social/contracts/profiles.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialAccount } from "@blast/core/modules/social/contracts/me.ts";
import { readSocialBody, readSocialJson, type SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { sanitizeSquareImage, storeSquareImage } from "@blast/server/modules/social/square-image.ts";
import { PROFILE_PICTURE_IMAGE } from "@blast/server/modules/social/profile-edit/picture.ts";
import { PROFILE_PICTURE_FOLDER, type ProfilePictureStore } from "@blast/server/modules/social/profile-edit/store.ts";

type EditRow = {
  callsign: string;
  callsign_editable: boolean;
  display_name: string | null;
  bio: string | null;
  links: ProfileLinks | null;
  profile_cover_url: string | null;
  avatar_url: string | null;
  picture: "upload" | "none" | null;
  source_avatar_url: string | null;
  hide_x: boolean;
};

/**
 * The sheet's view of the account: the shown name and picture (the public
 * identity, `social_account_identities`), the account's own picture choice,
 * and its source's picture (a new account's X avatar, a member's profile or
 * X avatar; none for a wallet-only account).
 */
const READ_EDIT = `
  SELECT i.callsign, a.profile_id IS NULL AS callsign_editable, i.display_name, a.bio, a.links, a.profile_cover_url, i.avatar_url, a.picture, a.hide_x,
    CASE WHEN a.profile_id IS NULL THEN a.x_avatar_url ELSE COALESCE(p.avatar_reference, p.x_avatar_reference) END
      AS source_avatar_url
  FROM social_accounts a
  JOIN social_account_identities i ON i.account_id = a.account_id
  LEFT JOIN mission_control_profiles p ON p.profile_id = a.profile_id
  WHERE a.account_id = $1`;

/** Null parameters keep their fields. An empty bio clears it, and so does a null link. */
const UPDATE_EDIT = `
  UPDATE social_accounts SET
    display_name = COALESCE($2::text, display_name),
    picture = CASE WHEN $3::text IS NULL THEN picture WHEN $3::text = 'none' THEN 'none' ELSE NULL END,
    picture_url = CASE WHEN $3::text IS NULL THEN picture_url ELSE NULL END,
    profile_cover_url = CASE WHEN $5::boolean THEN NULL ELSE profile_cover_url END,
    bio = CASE WHEN $4::text IS NULL THEN bio ELSE NULLIF($4::text, '') END,
    links = CASE WHEN $6::jsonb IS NULL THEN links ELSE NULLIF(jsonb_strip_nulls(coalesce(links, '{}') || $6::jsonb), '{}') END,
    hide_x = COALESCE($7::boolean, hide_x),
    profile_updated_at = now()
  WHERE account_id = $1`;

/** A member who takes the name on their Season Zero profile again holds none of their own (0235). */
const UPDATE_CALLSIGN = `
  UPDATE social_accounts a SET callsign = next.callsign, profile_updated_at = now()
  FROM (SELECT CASE WHEN EXISTS (
    SELECT 1 FROM social_accounts mine JOIN mission_control_profiles p ON p.profile_id = mine.profile_id
    WHERE mine.account_id = $1 AND p.callsign = $2::text) THEN NULL ELSE $2::text END AS callsign) next
  WHERE a.account_id = $1 AND a.callsign IS DISTINCT FROM next.callsign`;

const UPDATE_COVER = `
  UPDATE social_accounts SET profile_cover_url = $2, profile_updated_at = now()
  WHERE account_id = $1`;

const UPDATE_PICTURE = `
  UPDATE social_accounts SET picture = 'upload', picture_url = $2, profile_updated_at = now()
  WHERE account_id = $1`;

const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/**
 * A display name as stored: trimmed, inner whitespace runs as one space, 1
 * to 32 code points, no control or format characters; null when invalid.
 * (Onboarding's rule, `normalizeSocialDisplayName`, plus the whitespace and
 * control-character rules Mission Control's name editor applies.)
 */
export const editableDisplayNameSchema = z.string().transform((value) => value.trim().replace(/\s+/gu, " "))
  .refine((name) => !CONTROL.test(name) && [...name].length >= 1 && [...name].length <= SOCIAL_DISPLAY_NAME_MAX_CODE_POINTS);

export function editableDisplayName(value: unknown): string | null {
  const parsed = editableDisplayNameSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function editOf(row: EditRow, uploadAvailable: boolean, request: Request): SocialProfileEdit {
  const picture: ProfilePictureChoice = row.picture === "upload" ? "upload" : row.picture === "none" ? "none" : "source";
  return {
    callsign: row.callsign,
    callsign_editable: row.callsign_editable,
    display_name: row.display_name,
    ...(profileCoverRequested(request) ? { cover_url: row.profile_cover_url } : {}),
    ...(profileBioRequested(request) && row.bio !== null ? { bio: row.bio } : {}),
    ...(profileLinksRequested(request) && row.links !== null ? { links: row.links } : {}),
    picture,
    avatar_url: row.avatar_url,
    source_avatar_url: row.source_avatar_url,
    upload_available: uploadAvailable,
    ...(profileHideXRequested(request) ? { hide_x: row.hide_x } : {}),
  };
}

async function readEdit(db: ReadableDatabase, accountId: string, uploadAvailable: boolean, request: Request): Promise<SocialProfileEdit> {
  const row = (await db.read<EditRow>(READ_EDIT, [accountId])).rows[0];
  if (!row) throw new Error("The profile edit read matched no account.");
  return editOf(row, uploadAvailable, request);
}

async function changeCallsign(social: ModuleTransaction<"social">, accountId: string, callsign: string, findBlockedTerm: BlockedTermFinder): Promise<void> {
  await social.read("SELECT account_id FROM social_accounts WHERE account_id = $1 FOR UPDATE", [accountId]);
  const reason = await callsignUnavailableReason(social, callsign, findBlockedTerm, accountId);
  if (reason) throw callsignRefusal(reason);
  try {
    await social.write("social_accounts", UPDATE_CALLSIGN, [accountId, callsign]);
  } catch (error) {
    throw insertRefusal(error) ?? error;
  }
}

// Cookies and refreshed access tokens can change between the steps of one save.
// Legacy photo and text clients omit the guard. Covers always require it.
function checkOwner(request: Request, account: SocialAccount, required = false) {
  const expected = new URL(request.url).searchParams.get("owner");
  if ((required || expected !== null) && expected !== account.callsign) throw new SocialRouteError("invalid_request");
}

function editableBio(input: unknown): string | null {
  const bioInput = socialInput(socialProfileEditRequestSchema.shape.bio, input);
  const bio = bioInput === undefined ? null : normalizeProfileBio(bioInput);
  if (bio && /[\p{Cc}\p{Cs}]/u.test(bio)) throw new SocialRouteError("invalid_request");
  return bio;
}

/** The links an edit changes, with null for each one it removes, or null when it changes none. */
function editableLinks(input: unknown) {
  const links = Object.entries(socialInput(profileLinksEditSchema.optional(), input) ?? {});
  return links.length ? Object.fromEntries(links.map(([kind, handle]) => [kind, handle || null])) : null;
}

function editableCallsign(value: unknown): string | null {
  if (value === undefined) return null;
  const callsign = normalizeSocialCallsign(socialInput(z.string(), value, "invalid_callsign"));
  if (!isSocialCallsign(callsign)) throw new SocialRouteError("invalid_callsign");
  return callsign;
}

export type SocialProfileEditRouteDependencies = Readonly<{
  kit: SocialRouteKit;
  findBlockedTerm: BlockedTermFinder;
  /** The public picture store, or null when uploads are off. Resolved per request. */
  store: () => ProfilePictureStore | null;
}>;

/**
 * The own profile's edit sheet (OA-14; contract in
 * `contracts/profile-page.ts`), on the primary, for any signed-in account
 * (an X, Google, EVM, Solana or wallet-only account alike):
 *
 * - `GET /api/social/me/profile`: what the sheet shows.
 * - `PUT /api/social/me/profile` `{ callsign?, display_name?, bio?, links?, picture?, cover?: "none", hide_x? }`: bucket
 *   `social_account_update`; closed body (`invalid_request`), the name
 *   (`invalid_display_name`, then `blocked_term`), then one update. The
 *   answer is the sheet's state after it. Every account can rename its
 *   callsign; old names stay owned by that account and resolve to it. A
 *   Season Zero member's card keeps the name it was issued with.
 * - `PUT /api/social/me/profile/picture` or `/cover`: the image as the body (its
 *   `Content-Type`), at most 2 MiB; bucket `social_picture_upload`. Decoded
 *   and re-encoded outside any transaction (`invalid_image`), stored at its
 *   content address (`picture_upload_unavailable` without a store or when the
 *   store fails), then one update.
 *
 * The public identity reads the new name and picture at once; shared caches
 * of public profile reads may show the old ones for up to 30 s.
 */
export function createSocialProfileEditRoutes(dependencies: SocialProfileEditRouteDependencies) {
  const { kit, findBlockedTerm, store } = dependencies;
  const refuseBlocked = async (field: "bio" | "links", texts: readonly (string | null)[]) => {
    for (const text of texts) {
      if (text && (await findBlockedTerm(text)) !== null) throw new SocialRouteError("blocked_term", { extra: { field } });
    }
  };
  const spec = { auth: "account", account: "required", cache: "private" } as const;
  const label = { label: "social.profile_edit" } as const;

  function imageUpload(kind: "picture" | "cover") {
    const cover = kind === "cover";
    const limits = cover ? { ...PROFILE_PICTURE_IMAGE, side: PROFILE_COVER_WIDTH, height: PROFILE_COVER_HEIGHT } : PROFILE_PICTURE_IMAGE;
    return Object.freeze({
      PUT: kit.route({ ...spec, name: cover ? SOCIAL_PROFILE_COVER_ROUTE : SOCIAL_PROFILE_PICTURE_ROUTE, bucket: "social_picture_upload" }, async (context) => {
        checkOwner(context.request, context.account!, cover);
        const target = store();
        if (!target) throw new SocialRouteError("picture_upload_unavailable");
        const declared = context.request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? null;
        const bytes = await readSocialBody(context.request, PROFILE_PICTURE_MAX_BYTES);
        const accountId = context.account!.account_id;
        const edit = await timed("social.profile_picture", async () => {
          const sanitized = await sanitizeSquareImage(bytes, declared, limits);
          if (!sanitized.ok) throw new SocialRouteError("invalid_image", { extra: { reason: sanitized.reason } });
          const url = await storeSquareImage(target, cover ? "social-covers" : PROFILE_PICTURE_FOLDER, sanitized);
          if (!url) throw new SocialRouteError("picture_upload_unavailable");
          return context.transaction(async (social) => {
            await social.write("social_accounts", cover ? UPDATE_COVER : UPDATE_PICTURE, [accountId, url]);
            return readEdit(social, accountId, true, context.request);
          }, label);
        }, { operation: "upload", kind });
        return context.json(edit);
      }),
    });
  }

  return Object.freeze({
    profile: Object.freeze({
      GET: kit.route({ ...spec, name: SOCIAL_PROFILE_EDIT_READ_ROUTE, bucket: "social_me_read" }, async (context) => {
        const accountId = context.account!.account_id;
        const edit = await timed("social.profile_edit", () =>
          context.transaction((social) => readEdit(social, accountId, store() !== null, context.request), label),
        { operation: "read" }, { sampleRate: 0.1 });
        return context.json(edit);
      }),
      PUT: kit.route({ ...spec, name: SOCIAL_PROFILE_EDIT_ROUTE, bucket: "social_account_update" }, async (context) => {
        const body = await readSocialJson(context.request, [], ["callsign", "display_name", "bio", "links", "picture", "cover", "hide_x"]);
        checkOwner(context.request, context.account!, body.cover !== undefined);
        const callsign = editableCallsign(body.callsign);
        if (!socialProfileEditRequestSchema.shape.picture.safeParse(body.picture).success) {
          throw new SocialRouteError("invalid_request");
        }
        const removeCover = socialInput(socialProfileEditRequestSchema.shape.cover, body.cover) === "none";
        const bio = editableBio(body.bio);
        const links = editableLinks(body.links);
        const hideX = socialInput(socialProfileEditRequestSchema.shape.hide_x, body.hide_x) ?? null;
        let name: string | null = null;
        if (body.display_name !== undefined) {
          name = editableDisplayName(body.display_name);
          if (name === null) throw new SocialRouteError("invalid_display_name");
          if ((await findBlockedTerm(name)) !== null) throw blockedTerm("display_name");
        }
        await refuseBlocked("bio", [bio]);
        await refuseBlocked("links", Object.values(links ?? {}));
        const picture = (body.picture as "source" | "none" | undefined) ?? null;
        const accountId = context.account!.account_id;
        const edit = await timed("social.profile_edit", () =>
          context.transaction(async (social: ModuleTransaction<"social">) => {
            if (callsign !== null) await changeCallsign(social, accountId, callsign, findBlockedTerm);
            if (name !== null || picture !== null || bio !== null || links !== null || hideX !== null || removeCover) {
              await social.write("social_accounts", UPDATE_EDIT, [accountId, name, picture, bio, removeCover, links && JSON.stringify(links), hideX]);
            }
            return readEdit(social, accountId, store() !== null, context.request);
          }, { ...label, isolationLevel: "READ COMMITTED" }),
        { operation: "write", fields: [callsign !== null && "callsign", name !== null && "display_name", bio !== null && "bio", links !== null && "links", picture !== null && "picture", removeCover && "cover", hideX !== null && "hide_x"].filter(Boolean).join(",") || "none" });
        return context.json(edit);
      }),
    }),
    picture: imageUpload("picture"),
    cover: imageUpload("cover"),
  });
}
