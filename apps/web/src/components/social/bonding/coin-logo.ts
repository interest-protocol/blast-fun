import { CREATE_LOGO_MAX_BYTES, CREATE_LOGO_SIDE, CREATE_LOGO_TYPES, SOCIAL_COIN_LOGO_PATH, coinLogoResponseSchema } from "@blast/core/web/contracts/create.ts";
import { callSocialApi, type ApiResult, type SocialApiOptions } from "#web/components/social/social-api.ts";
import { LOGO_PICK_MAX_MB } from "#web/components/blast-ui/blocks/coin/coin-fields.ts";
import { cropImage } from "#web/lib/crop-image.ts";

const UNREADABLE = "This image couldn’t be read. Try another one.";
const TOO_SMALL = "Use an image at least 64 pixels wide and tall.";
const SHAPE = { ratio: 1, width: (side: number) => Math.min(CREATE_LOGO_SIDE, side), fallback: "image/png" } as const;

export type LogoUpload = Readonly<{ url: string }> | Readonly<{ error: string }>;

/**
 * What is sent for a picked file: a square 512 px copy, so a phone photo uploads in a moment. A GIF, or a WebP the
 * server takes as it is, goes unchanged, because a copy drawn in the browser would stop its motion.
 */
async function prepareLogo(file: File): Promise<Readonly<{ blob: Blob }> | Readonly<{ error: string }>> {
  if (!(CREATE_LOGO_TYPES as readonly string[]).includes(file.type)) return { error: "Use a PNG, JPG, WebP or GIF image." };
  if (file.size > LOGO_PICK_MAX_MB * 1_000_000) return { error: `Use an image under ${LOGO_PICK_MAX_MB} MB.` };
  if (file.type === "image/gif" && file.size > CREATE_LOGO_MAX_BYTES) return { error: "Use a GIF under 2 MB." };
  if (file.type === "image/gif" || (file.type === "image/webp" && file.size <= CREATE_LOGO_MAX_BYTES)) return { blob: file };
  const blob = await cropImage(file, SHAPE);
  if (typeof blob === "string") return { error: blob === "small" ? TOO_SMALL : UNREADABLE };
  return { blob };
}

function refusal(result: Exclude<ApiResult<unknown>, { status: "ok" }>): string {
  switch (result.code) {
    case "invalid_logo":
      return "This image can’t be a logo. Try a PNG or JPG.";
    case "rate_limited":
      return "Too many uploads. Try again in a few minutes.";
    case "unauthorized":
    case "authentication_unavailable":
      return "Sign in again to upload a logo.";
    case "network_unavailable":
      return "The logo didn’t upload. Check your connection and try again.";
    default:
      return "The logo didn’t upload. Try again, or paste a link.";
  }
}

/** Stores a picked logo and answers its public address. The coin itself changes only when its creator signs the edit. */
export async function uploadCoinLogo(options: SocialApiOptions, file: File): Promise<LogoUpload> {
  const prepared = await prepareLogo(file);
  if ("error" in prepared) return prepared;
  const result = await callSocialApi(options, SOCIAL_COIN_LOGO_PATH, { method: "PUT", raw: prepared.blob }, coinLogoResponseSchema);
  return result.status === "ok" ? { url: result.body.logo_url } : { error: refusal(result) };
}
