"use client";

import { ProfileFollowView } from "#web/components/blast-ui/blocks/profile/ProfileFollowView.tsx";

import { useState } from "react";

import type { SocialProfile } from "@blast/core/web/contracts/profiles.ts";

import { useSignInGate } from "#web/components/social/SignInGate.tsx";
import { followErrorMessage } from "#web/components/social/viewer-state-client.ts";
import { useViewerFollow, useViewerFollowReadFailed, useViewerStateStore } from "#web/components/social/ViewerState.tsx";

/** What a follow control and the connection counts need of a profile. */
export type IdentityProfile = Pick<SocialProfile, "callsign" | "display_name" | "bio" | "avatar_url" | "x_handle" | "verified" | "private">;

/**
 * Follow on a profile: "Follow" (ink), then "Following" (line), which reads
 * "Unfollow" on hover. A visitor's opens the sign-in sheet. The label
 * changes once the follow route accepts; a refusal says why.
 */
export function ProfileFollow({ callsign, undo = false, followingHint, size }: Readonly<{ callsign: string; undo?: boolean; followingHint?: boolean; size?: "sm" | "lg" }>) {
  const gate = useSignInGate();
  const store = useViewerStateStore();
  const following = useViewerFollow({ kind: "account", callsign }) ?? followingHint;
  const readFailed = useViewerFollowReadFailed({ kind: "account", callsign });
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  async function toggle() {
    if (following === undefined || gate.sessionPending || !store) return;
    // Shown at once; a refusal puts the button back and says why.
    const next = undo || following !== true;
    setError(null);
    setAnnouncement("");
    try {
      const result = await store.setFollowing({ kind: "account", callsign }, next);
      if (result.status !== "ok") setError(followErrorMessage(result, next));
      else setAnnouncement(next ? `Now following @${callsign}` : `Unfollowed @${callsign}`);
    } catch {
      setError(followErrorMessage({ status: "error" }, next));
    }
  }
  return (
    <><span role="status" className="sr">{announcement}</span><ProfileFollowView
      size={size}
      undo={undo}
      callsign={callsign}
      error={error}
      following={gate.sessionPending ? undefined : following}
      readFailed={readFailed}
      onRetryRead={() => store?.want({ callsigns: [callsign] })}
      onSignIn={gate.openSignIn}
      onToggle={toggle}
      signInHref={gate.signedIn || gate.sessionPending ? null : gate.signInHref}
    /></>
  );
}
