"use client";

/*
 * The counts row on the board: "2,046 followers · 6 following", each figure a link to its list.
 * Launched and invited join it when the reads that carry them exist (the Claims rebuild owns
 * launches, and the referral read is the Invites page's); a count with no read is not drawn.
 */
import { Fragment } from "react";

import { IntentLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { connectionsPagePath } from "@blast/core/web/contracts/connections.ts";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { PublicError, publicErrorMessage } from "#web/lib/errors.ts";

import type { ProfileScreenProfile } from "./ProfileScreen";
import { useConnectionCounts, usePrefetchConnections } from "./use-connections";

const TABS = ["followers", "following"] as const;

export function ProfileConnectionStats({ profile, own }: Readonly<{ profile: ProfileScreenProfile; own: boolean }>) {
  const prefetch = usePrefetchConnections(profile.callsign, profile.private);
  const counts = useConnectionCounts(profile.callsign, profile.private);
  if ((profile.private && !own) || (counts.error instanceof PublicError && counts.error.code === "not_found")) return null;
  return (
    <>
      {TABS.map((tab, index) => (
        <Fragment key={tab}>
          {index > 0 ? <span aria-hidden="true">·</span> : null}
          <IntentLink href={connectionsPagePath(profile.callsign, tab)} onFocus={() => prefetch(tab)} onMouseEnter={() => prefetch(tab)}>
            <b>{counts.data ? counts.data[tab].toLocaleString("en-US") : counts.isPending ? <SkeletonText>000</SkeletonText> : "—"}</b> {tab}
          </IntentLink>
        </Fragment>
      ))}
      {counts.isError ? <>
        <small role="alert"><DiagnosticText message={publicErrorMessage(counts.error, "Counts unavailable.")} /></small>
        <KitButton onClick={() => void counts.refetch()} size="xs" variant="text">Retry counts</KitButton>
      </> : null}
    </>
  );
}
