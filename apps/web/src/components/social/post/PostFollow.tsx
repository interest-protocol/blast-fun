"use client";

import { CoinFollow } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useState } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useSocialViewer } from "../SignInGate";
import { followErrorMessage } from "../viewer-state-client";
import { useViewerFollow, useViewerStateStore } from "../ViewerState";

/**
 * Follow in a post (FEATURE-MAP §3.3): shown to a signed-in viewer for a
 * named author they do not follow, never on their own posts and never to a
 * visitor. It appears once the viewer state says "not following" (no flash
 * for an author already followed), and after a tap it stays in place as
 * "Following", so the card does not jump. Writes go
 * through the follow routes; the label changes once the route accepts; a
 * toast explains a failed action.
 */
export function PostFollow({ callsign, persistent = false }: Readonly<{ callsign: string; persistent?: boolean }>) {
  const viewer = useSocialViewer();
  const store = useViewerStateStore();
  const following = useViewerFollow({ kind: "account", callsign });
  const toast = useToast();
  const [shown, setShown] = useState(false);
  // Derived while rendering: the button appears the first time the viewer is known not to follow.
  if (!shown && following === false) setShown(true);
  if (!viewer.signedIn || !store || (persistent ? following === undefined : !shown) || viewer.callsign === callsign) return null;

  const on = following === true;
  async function toggle() {
    if (!store) return;
    const next = !on;
    // Shown at once; a refusal puts the button back.
    const result = await store.setFollowing({ kind: "account", callsign }, next).catch(() => ({ status: "error" as const }));
    if (result.status !== "ok") toast(followErrorMessage(result, next), { id: `follow:${callsign}`, tone: "error", life: 7000 });
  }

  const label = on ? `Following @${callsign}. Unfollow` : `Follow @${callsign}`;
  if (persistent) return <CoinFollow following={on} callsign={callsign} onToggle={toggle} />;
  return <KitButton className={styles.follow} aria-label={label} aria-pressed={on} data-follow-button="" onClick={toggle} size="sm">{on ? "Following" : "Follow"}</KitButton>;
}
