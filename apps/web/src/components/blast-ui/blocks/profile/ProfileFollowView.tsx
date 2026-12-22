"use client";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import styles from "./Profile.module.css";
import type { MouseEvent } from "react";

function followActionLabel(callsign: string, following: boolean, undo: boolean) {
  if (undo) return `Undo unfollow @${callsign}`;
  return following ? `Following @${callsign}. Unfollow` : `Follow @${callsign}`;
}

type FollowSize = "sm" | "lg";

function FollowReadStatus({ callsign, failed, onRetry, size }: Readonly<{ callsign: string; failed: boolean; onRetry?: () => void; size: FollowSize }>) {
  return <KitButton
    data-main=""
    aria-label={failed ? `Relationship unavailable. Retry status for @${callsign}` : `Checking follow status for @${callsign}`}
    aria-busy={!failed || undefined}
    className={styles.follow}
    disabled={!failed}
    onClick={onRetry}
    size={size}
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
  size = "sm",
}: Readonly<{
  callsign: string;
  /** `lg` where Follow is the page's main action, `sm` on a row. */
  size?: FollowSize;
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
      <KitButtonLink className={styles.follow} data-gated="sign-in" data-main="" href={signInHref} onClick={onSignIn} prefetch={false} size={size} variant="primary">
        Follow<span className="sr"> @{callsign}</span>
      </KitButtonLink>
    );
  }
  if (following === undefined) return <FollowReadStatus callsign={callsign} failed={readFailed} onRetry={onRetryRead} size={size} />;
  const on = following;
  return (
    <div data-main="">
      <KitButton
        block={size === "lg"}
        aria-label={followActionLabel(callsign, on, undo)}
        aria-pressed={on}
        className={styles.follow}
        data-feel-follow=""
        data-state={on ? "following" : "not-following"}
        onClick={onToggle}
        size={size}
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
