"use client";

import type { LogoPick } from "#web/components/blast-ui/blocks/coin/coin-fields.ts";
import type { TokenSource } from "#web/components/social/social-api.ts";
import { uploadCoinLogo, UPLOAD_FAILED } from "./coin-logo.ts";
import { usePicturePick } from "./use-picture-pick.ts";

/** The logo box's upload: the stored address becomes the draft's logo, so what is seen is what gets signed. */
export function useLogoPick(getAccessToken: TokenSource | undefined, iconUrl: string, onStored: (url: string) => void): LogoPick {
  return usePicturePick({ getAccessToken, current: iconUrl, send: uploadCoinLogo, failed: UPLOAD_FAILED, onStored });
}
