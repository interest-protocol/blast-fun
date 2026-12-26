"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { CreatorBanner, CreatorLinks } from "@blast/core/web/contracts/creator-claims.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { BannerField } from "#web/components/social/create/BannerField.tsx";
import { walletIdentityScope } from "#web/components/social/queries.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { BANNER_FAILED, BANNER_PICK_MAX_MB, REMOVE_FAILED, removeCoinBanner, uploadCoinBanner } from "./coin-banner.ts";
import { useCreatorLinks, type CreatorLinksGate } from "./creator-links.ts";
import { usePicturePick } from "./use-picture-pick.ts";

/**
 * The coin's banner, for its creator. It lives off chain with the coin's links, so a picked picture is on
 * the page at once and no wallet signs. Nothing shows while the server can't change a live coin's banner.
 */
export function CoinBanner({ gate }: Readonly<{ gate: CreatorLinksGate }>) {
  const cover = useCreatorLinks(gate)?.cover;
  return cover === undefined ? null : <BannerEditor launchId={gate.launchId} cover={cover} />;
}

function BannerEditor({ launchId, cover }: Readonly<{ launchId: string; cover: CreatorBanner["cover"] }>) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const router = useRouter();
  const toast = useToast();
  const { getAccessToken } = viewer;
  const [removing, setRemoving] = useState(false);
  const [refused, setRefused] = useState("");

  const key = queryKeys.me.creatorLinks(walletIdentityScope(viewer), launchId);

  async function show(next: CreatorBanner["cover"]) {
    // A reread still on its way knows the banner from before this change.
    await client.cancelQueries({ queryKey: key });
    client.setQueryData<CreatorLinks | null>(key, (links) => links && { ...links, cover: next });
    toast(next ? "Banner updated" : "Banner removed");
    router.refresh();
  }

  /** An answer that got lost may still have changed the banner. */
  const reread = () => void client.invalidateQueries({ queryKey: key });

  const pick = usePicturePick({
    getAccessToken, current: cover?.url ?? null, failed: BANNER_FAILED, onStored: (next: CreatorBanner["cover"]) => void show(next),
    onFailed: (error, open) => {
      if (!open) toast(error, { tone: "error" });
      reread();
    },
    send: (options, file) => uploadCoinBanner({ launchId, options }, file),
  });

  async function remove() {
    setRemoving(true);
    const options = { getAccessToken: getAccessToken ?? (async () => null), signal: AbortSignal.timeout(30_000) };
    const result = await removeCoinBanner({ launchId, options }).catch(() => ({ error: REMOVE_FAILED }));
    setRemoving(false);
    if ("stored" in result) return show(result.stored);
    setRefused(result.error);
    reread();
  }

  return <BannerField compact maxMb={BANNER_PICK_MAX_MB} state={{ cover, coverPreview: pick.preview }} busy={removing}
    error={pick.error || refused}
    onPick={(file) => { setRefused(""); pick.onPick(file); }}
    onRemove={() => { setRefused(""); pick.clearError(); void remove(); }} />;
}
