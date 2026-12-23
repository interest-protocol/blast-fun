"use client";

import { ProfileFollowView } from "#web/components/blast-ui/blocks/profile/ProfileFollowView.tsx";

import { useState } from "react";

import type { SocialProfile } from "@blast/core/web/contracts/profiles.ts";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useSignInGate } from "#web/components/social/SignInGate.tsx";
import { followErrorMessage, type SocialCallFailure } from "#web/components/social/viewer-state-client.ts";
import { useViewerFollow, useViewerFollowReadFailed, useViewerStateStore } from "#web/components/social/ViewerState.tsx";

/** What a follow control and the connection counts need of a profile. */
export type IdentityProfile = Pick<SocialProfile, "callsign" | "display_name" | "bio" | "avatar_url" | "x_handle" | "verified" | "private">;

/**
 * Follow on a profile: "Follow" (ink), then "Following" (line), which reads
 * "Unfollow" on hover. A visitor's opens the sign-in sheet. The label
 * changes at once; a refusal puts it back and a toast says why, so nothing
 * around the button moves.
 */
export function ProfileFollow({ callsign, undo = false, followingHint, size }: Readonly<{ callsign: string; undo?: boolean; followingHint?: boolean; size?: "sm" | "lg" }>) {
  const gate = useSignInGate();
  const store = useViewerStateStore();
  const following = useViewerFollow({ kind: "account", callsign }) ?? followingHint;
  const readFailed = useViewerFollowReadFailed({ kind: "account", callsign });
  const toast = useToast();
  const [failed, setFailed] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  async function toggle() {
    if (following === undefined || gate.sessionPending || !store) return;
    const next = undo || following !== true;
    const id = `follow:${callsign}`;
    const refused = (failure: SocialCallFailure) => {
      setFailed(true);
      toast(followErrorMessage(failure, next), { id, tone: "error", life: 7000 });
    };
    setAnnouncement("");
    try {
      const result = await store.setFollowing({ kind: "account", callsign }, next);
      if (result.status !== "ok") {
        refused(result);
        return;
      }
      const done = next ? `Now following @${callsign}` : `Unfollowed @${callsign}`;
      setAnnouncement(done);
      // The button says it. Only a refusal still on screen needs correcting, in its own toast.
      if (failed) toast(done, { id });
      setFailed(false);
    } catch {
      refused({ status: "error" });
    }
  }
  return (
    <><span role="status" className="sr">{announcement}</span><ProfileFollowView
      size={size}
      undo={undo}
      callsign={callsign}
      following={gate.sessionPending ? undefined : following}
      readFailed={readFailed}
      onRetryRead={() => store?.want({ callsigns: [callsign] })}
      onSignIn={gate.openSignIn}
      onToggle={toggle}
      signInHref={gate.signedIn || gate.sessionPending ? null : gate.signInHref}
    /></>
  );
}
