import { CREATE_LOGO_MAX_BYTES, CREATE_LOGO_SIDE, CREATE_LOGO_TYPES, SOCIAL_COIN_LOGO_PATH, coinLogoResponseSchema } from "@blast/core/web/contracts/create.ts";
import { callSocialApi, type ApiResult, type SocialApiOptions } from "#web/components/social/social-api.ts";
import { LOGO_PICK_MAX_MB } from "#web/components/blast-ui/blocks/coin/coin-fields.ts";
import { cropImage } from "#web/lib/crop-image.ts";

const UNREADABLE = "Can’t read this image. Try another one.";
const TOO_SMALL = "Use an image at least 64 pixels wide.";
export const UPLOAD_FAILED = "Upload failed. Try again or use a link.";
const SHAPE = { ratio: 1, width: (side: number) => Math.min(CREATE_LOGO_SIDE, side), fallback: "image/png" } as const;

export type LogoUpload = Readonly<{ url: string }> | Readonly<{ error: string }>;

/**
 * What is sent for a picked file: a square 512 px copy, so a phone photo uploads in a moment. A GIF or WebP
 * goes unchanged, because a copy drawn in the browser would stop its motion.
 */
async function prepareLogo(file: File): Promise<Readonly<{ blob: Blob }> | Readonly<{ error: string }>> {
  if (!(CREATE_LOGO_TYPES as readonly string[]).includes(file.type)) return { error: "Use a PNG, JPG, WebP or GIF image." };
  if (file.type === "image/gif" || file.type === "image/webp") {
    return file.size <= CREATE_LOGO_MAX_BYTES ? { blob: file } : { error: "Use a GIF or WebP under 2 MB." };
  }
  if (file.size > LOGO_PICK_MAX_MB * 1_000_000) return { error: `Use an image under ${LOGO_PICK_MAX_MB} MB.` };
  const blob = await cropImage(file, SHAPE);
  if (typeof blob === "string") return { error: blob === "small" ? TOO_SMALL : UNREADABLE };
  return { blob };
}

function refusal(result: Exclude<ApiResult<unknown>, { status: "ok" }>): string {
  switch (result.code) {
    case "invalid_logo":
      return "Can’t use this image. Try a PNG or JPG.";
    case "rate_limited":
      return "Too many uploads. Try again later.";
    case "unauthorized":
    case "authentication_unavailable":
      return "Sign in again to upload a logo.";
    case "network_unavailable":
      return "Upload failed. Check your connection.";
    default:
      return UPLOAD_FAILED;
  }
}

/** Stores a picked logo and answers its public address. The coin itself changes only when its creator signs the edit. */
export async function uploadCoinLogo(options: SocialApiOptions, file: File): Promise<LogoUpload> {
  const prepared = await prepareLogo(file);
  if ("error" in prepared) return prepared;
  const result = await callSocialApi(options, SOCIAL_COIN_LOGO_PATH, { method: "PUT", raw: prepared.blob }, coinLogoResponseSchema);
  return result.status === "ok" ? { url: result.body.logo_url } : { error: refusal(result) };
}
