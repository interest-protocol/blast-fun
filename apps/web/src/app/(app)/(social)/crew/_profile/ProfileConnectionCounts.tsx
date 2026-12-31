"use client";

import clsx from "clsx";
import { Fragment } from "react";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { PublicError, publicErrorMessage } from "#web/lib/errors.ts";
import { connectionsPagePath } from "@blast/core/web/contracts/connections.ts";
import type { IdentityProfile } from "./ProfileFollow.tsx";
import { useConnectionCounts, usePrefetchConnections } from "#web/components/social/profile/use-connections.ts";
import styles from "#web/components/social/profile/Connections.module.css";

/** Most accounts have few followers: a wider place would pull the wallet beside it along when the count arrives. */
const FEW = "0";

/** "1,204 followers · 312 following" (the Profile board), each a link to its list. */
export function ProfileConnectionCounts({ profile, inline, loading = false, className }: Readonly<{ profile: IdentityProfile; inline?: boolean; loading?: boolean; className?: string }>) {
  const prefetch = usePrefetchConnections(profile.callsign);
  const counts = useConnectionCounts(profile.callsign);
  if (counts.error instanceof PublicError && counts.error.code === "not_found") return null;
  if (loading) return <ProfileConnectionCountsSkeleton className={className} />;
  const links = <>
    {(["followers", "following"] as const).map((tab, index) => <Fragment key={tab}>
      {index > 0 ? <span aria-hidden="true">·</span> : null}
      <IntentLink href={connectionsPagePath(profile.callsign, tab)} onMouseEnter={() => prefetch(tab)} onFocus={() => prefetch(tab)}>
        <b>{counts.data ? counts.data[tab].toLocaleString("en-US") : counts.isPending ? <SkeletonText>{FEW}</SkeletonText> : "—"}</b> {tab === "followers" && counts.data?.followers === 1 ? "follower" : tab}
      </IntentLink>
    </Fragment>)}
    {counts.isError ? <>
      <small role="alert"><DiagnosticText message={publicErrorMessage(counts.error, "Counts unavailable.")} /></small>
      <KitButton className={styles.retryCounts} onClick={() => void counts.refetch()} size="xs" variant="text">Retry counts</KitButton>
    </> : null}
  </>;
  return inline ? links : <div className={clsx(styles.counts, className)} aria-busy={counts.isPending || undefined}>{links}</div>;
}

function ProfileConnectionCountsSkeleton({ className }: Readonly<{ className?: string }>) {
  return <div aria-hidden="true" className={clsx(styles.counts, className)}>
    {["followers", "following"].map((label, index) => <Fragment key={label}>
      {index > 0 ? <span>·</span> : null}
      <span className={styles.countPlaceholder}><b><SkeletonText>{FEW}</SkeletonText></b> {label}</span>
    </Fragment>)}
  </div>;
}
