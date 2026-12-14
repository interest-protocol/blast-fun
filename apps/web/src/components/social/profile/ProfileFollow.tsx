"use client";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { useState, type MouseEvent } from "react";

import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import type { SocialProfile } from "@blast/core/web/contracts/profiles.ts";

import { useSignInGate } from "../SignInGate";
import { followErrorMessage } from "../viewer-state-client";
import { useViewerFollow, useViewerFollowReadFailed, useViewerStateStore } from "../ViewerState";
import styles from "./Profile.module.css";

/** What a follow control and the connection counts need of a profile. */
export type IdentityProfile = Pick<SocialProfile, "callsign" | "display_name" | "bio" | "avatar_url" | "x_handle" | "verified" | "private">;

function followActionLabel(callsign: string, following: boolean, undo: boolean) {
  if (undo) return `Undo unfollow @${callsign}`;
  return following ? `Following @${callsign}. Unfollow` : `Follow @${callsign}`;
}

function FollowReadStatus({ callsign, failed, onRetry }: Readonly<{ callsign: string; failed: boolean; onRetry?: () => void }>) {
  return <KitButton
    aria-label={failed ? `Relationship unavailable. Retry status for @${callsign}` : `Checking follow status for @${callsign}`}
    aria-busy={!failed || undefined}
    className={styles.follow}
    disabled={!failed}
    onClick={onRetry}
    size="sm"
    variant="line"
  >{failed ? "Retry status" : <SkeletonText>Following</SkeletonText>}</KitButton>;
}

/** Follow's markup for a state (§3.3, 40 high), without the viewer wiring. */
export function ProfileFollowView({
  callsign,
  signInHref,
  onSignIn,
  following,
  error = null,
  onToggle,
  undo = false,
  readFailed = false,
  onRetryRead,
}: Readonly<{
  callsign: string;
  /** A visitor's sign-in link (the control is then that link), or null for a signed-in viewer. */
  signInHref: string | null;
  onSignIn?: (event: MouseEvent) => void;
  following: boolean | undefined;
  error?: string | null;
  onToggle?: () => void;
  undo?: boolean;
  readFailed?: boolean;
  onRetryRead?: () => void;
}>) {
  if (signInHref !== null) {
    return (
      <KitButtonLink className={styles.follow} data-gated="sign-in" href={signInHref} onClick={onSignIn} prefetch={false} size="sm" variant="primary">
        Follow<span className="sr"> @{callsign}</span>
      </KitButtonLink>
    );
  }
  if (following === undefined) return <FollowReadStatus callsign={callsign} failed={readFailed} onRetry={onRetryRead} />;
  const on = following;
  return (
    <div>
      <KitButton
        aria-label={followActionLabel(callsign, on, undo)}
        aria-pressed={on}
        className={styles.follow}
        data-feel-follow=""
        data-state={on ? "following" : "not-following"}
        onClick={onToggle}
        size="sm"
        variant={on ? "line" : "primary"}
      >
        {undo ? "Undo" : on ? (
          <>
            <span className={styles.lOn}>Following</span>
            <span className={styles.lHover}>Unfollow</span>
          </>
        ) : (
          "Follow"
        )}
        <span className="sr"> @{callsign}</span>
      </KitButton>
      {error ? (
        <p className={styles.followError} role="alert">
          <DiagnosticText message={error} /> <KitButton size="xs" variant="text" aria-label={`Retry follow action for @${callsign}`} onClick={onToggle} type="button">Retry</KitButton>
        </p>
      ) : null}
    </div>
  );
}

/**
 * Follow on a profile: "Follow" (ink), then "Following" (line), which reads
 * "Unfollow" on hover. A visitor's opens the sign-in sheet. The label
 * changes once the follow route accepts; a refusal says why.
 */
export function ProfileFollow({ callsign, undo = false, followingHint }: Readonly<{ callsign: string; undo?: boolean; followingHint?: boolean }>) {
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
