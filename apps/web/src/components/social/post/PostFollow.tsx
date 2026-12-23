"use client";

import { CoinFollow } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import clsx from "clsx";
import { FollowingIcon } from "#web/components/blast-ui/Icons.tsx";
import { useState } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useSocialViewer } from "../SignInGate";
import { followErrorMessage } from "../viewer-state-client";
import { useViewerFollow, useViewerStateStore } from "../ViewerState";
import styles from "./PostFollow.module.css";

/**
 * Follow in a post (FEATURE-MAP §3.3): shown to a signed-in viewer for a
 * named author they do not follow, never on their own posts and never to a
 * visitor. It appears once the viewer state says "not following" (no flash
 * for an author already followed), and after a tap it stays in place as
 * "Following" (hover: "Unfollow"), so the card does not jump. Writes go
 * through the follow routes; the label changes once the route accepts; a
 * toast explains a failed action.
 */
export function PostFollow({ callsign, iconOnly = false, persistent = false }: Readonly<{ callsign: string; iconOnly?: boolean; persistent?: boolean }>) {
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
    if (result.status !== "ok") toast(followErrorMessage(result, next));
  }

  const label = on ? `Following @${callsign}. Unfollow` : `Follow @${callsign}`;
  if (persistent && !iconOnly) return <CoinFollow following={on} callsign={callsign} onToggle={toggle} />;
  return (
    <ButtonBase
      aria-label={label}
      aria-pressed={on}
      className={clsx(styles.follow, on && styles.on)}
      data-follow-button=""
      onClick={toggle}
    >
      {iconOnly ? (on ? <FollowingIcon /> : (
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M15 19a6 6 0 0 0-12 0M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM16 10h6m-3-3v6" />
        </svg>
      )) : <>
      <span aria-hidden="true" className={styles.lOff}>Follow</span>
      <span aria-hidden="true" className={styles.lOn}>Following</span>
      <span aria-hidden="true" className={styles.lHover}>Unfollow</span>
      </>}
    </ButtonBase>
  );
}
