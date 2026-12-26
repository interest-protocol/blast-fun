import { CREATOR_BANNER_PATH, creatorBannerSchema, type CreatorBanner } from "@blast/core/web/contracts/creator-claims.ts";
import { SALE_COVER_FIELD, SALE_COVER_HEIGHT, SALE_COVER_TYPES, SALE_COVER_WIDTH } from "@blast/core/web/contracts/sales.ts";
import { callSocialApi, type ApiResult, type SocialApiOptions } from "#web/components/social/social-api.ts";
import { cropImage } from "#web/lib/crop-image.ts";
import type { PictureUpload } from "./use-picture-pick.ts";

/** The largest picture the banner box takes; it is made small before it is sent. */
export const BANNER_PICK_MAX_MB = 10;
export const BANNER_FAILED = "The banner didn’t upload. Try again.";
export const REMOVE_FAILED = "The banner is still there. Try again.";
const MIN_HEIGHT = 128;
const SHAPE = {
  ratio: SALE_COVER_WIDTH / SALE_COVER_HEIGHT, width: (cropped: number) => Math.min(SALE_COVER_WIDTH, cropped), minHeight: MIN_HEIGHT, fallback: "image/png",
} as const;

type Cover = CreatorBanner["cover"];
export type BannerCall = Readonly<{ launchId: string; options: SocialApiOptions }>;

function bannerPath(launchId: string) {
  return `${CREATOR_BANNER_PATH}?${new URLSearchParams({ launch_id: launchId })}`;
}

function refusal(result: Exclude<ApiResult<unknown>, { status: "ok" }>, failed: string): string {
  switch (result.code) {
    case "invalid_cover":
      return "Can’t use this image. Try a PNG or JPG.";
    case "rate_limited":
      return "Too many changes. Try again later.";
    case "not_creator_recipient":
      return "Only the coin’s creator can change its banner.";
    case "unauthorized":
    case "authentication_unavailable":
      return "Sign in again to change the banner.";
    case "network_unavailable":
      return "No connection. Try again.";
    default:
      return failed;
  }
}

/** Cuts the picked file to the banner's shape and size, then puts it on the coin's page at once: no wallet signs. */
export async function uploadCoinBanner({ launchId, options }: BannerCall, file: File): Promise<PictureUpload<Cover>> {
  if (!(SALE_COVER_TYPES as readonly string[]).includes(file.type)) return { error: "Use a PNG, JPG or WebP image." };
  if (file.size > BANNER_PICK_MAX_MB * 1_000_000) return { error: `Use an image under ${BANNER_PICK_MAX_MB} MB.` };
  const picture = await cropImage(file, SHAPE);
  if (typeof picture === "string") {
    return { error: picture === "small" ? `Use a larger image, at least ${MIN_HEIGHT * SHAPE.ratio} × ${MIN_HEIGHT} px.` : "Can’t read this image. Try another one." };
  }
  const form = new FormData();
  form.set(SALE_COVER_FIELD, picture, "banner");
  const result = await callSocialApi(options, bannerPath(launchId), { method: "POST", form }, creatorBannerSchema);
  return result.status === "ok" ? { stored: result.body.cover } : { error: refusal(result, BANNER_FAILED) };
}

export async function removeCoinBanner({ launchId, options }: BannerCall): Promise<PictureUpload<Cover>> {
  const result = await callSocialApi(options, bannerPath(launchId), { method: "DELETE" }, creatorBannerSchema);
  return result.status === "ok" ? { stored: result.body.cover } : { error: refusal(result, REMOVE_FAILED) };
}
