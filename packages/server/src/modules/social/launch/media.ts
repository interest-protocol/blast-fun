import { recordMetric } from "@blast/core/lib/metrics.ts";
import type { LaunchAssetRemover } from "@blast/server/modules/launch-assets/store.ts";
import { CREATE_LOGO_FOLDER } from "@blast/server/modules/social/create/logo.ts";

export type DetachedLaunchMedia = Readonly<{ logoUrl: string | null; coverUrl: string | null }>;

export const draftLogoFolder = (draftId: string): string => `${CREATE_LOGO_FOLDER}/${draftId}`;

/** Older content-addressed logos may be shared or on-chain. Never remove those. */
export function ownedDraftLogo(draftId: string, url: string | null): string | null {
  return url && URL.canParse(url) && new URL(url).pathname.startsWith(`/${draftLogoFolder(draftId)}/`) ? url : null;
}

export async function removeLaunchMediaObject(store: LaunchAssetRemover | null, url: string | null, operation: "cover_remove" | "logo_remove"): Promise<void> {
  if (!url) return;
  try {
    if (!store) throw new Error("no store");
    await store.remove(url);
  } catch {
    recordMetric("social.launch", { operation, outcome: "failed" });
  }
}

/** Call only after the transaction releases these draft-only references. */
export async function disposeDetachedLaunchMedia(draftId: string, media: DetachedLaunchMedia, logoStore: LaunchAssetRemover | null, coverStore: LaunchAssetRemover | null): Promise<void> {
  await Promise.all([
    removeLaunchMediaObject(logoStore, ownedDraftLogo(draftId, media.logoUrl), "logo_remove"),
    removeLaunchMediaObject(coverStore, media.coverUrl, "cover_remove"),
  ]);
}
