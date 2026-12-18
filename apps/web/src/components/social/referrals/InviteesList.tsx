"use client";

import { PeopleIcon } from "#web/components/blast-ui/Icons.tsx";
import clsx from "clsx";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { REFERRAL_INVITEES_PATH, referralInviteesSchema, type ReferralInvitee } from "@blast/core/modules/social/referrals/contracts.ts";
import { Button, ButtonLink } from "#web/components/blast-ui/Button.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ChevronIcon, ExternalIcon } from "#web/components/blast-ui/Icons.tsx";
import { NavPending } from "#web/components/blast-ui/NavigationLink.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { unwrapApiResult, VIEWER_STALE_MS } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { Avatar } from "../profile/parts.tsx";
import styles from "./InvitesPage.module.css";

const INVITEES_UNAVAILABLE = "Invites couldn’t load";

function InviteeRow({ person }: Readonly<{ person: ReferralInvitee }>) {
  const xHandle = person.x_handle ? `@${person.x_handle}` : null;
  const name = person.display_name ?? person.callsign ?? xHandle ?? "Blast member";
  // A row opens the Blast profile; only someone who has not picked a callsign yet has none, and
  // their row says so and opens X instead, so the two destinations never look alike.
  const offBlast = !person.callsign && xHandle;
  const identity = (
    <>
      <Avatar seed={person.callsign ?? person.id} url={person.avatar_url} size={40} />
      <span className={styles.identity}>
        <span className={styles.name}>{name}</span>
        <span>
          {person.joined_at_ms !== undefined ? <>Joined <DateStamp at={person.joined_at_ms} plain /></> : null}
          {offBlast ? <>{person.joined_at_ms !== undefined ? " · " : null}{xHandle} on X</> : null}
        </span>
      </span>
    </>
  );

  if (person.callsign) {
    return (
      <li>
        <ButtonLink className={styles.person} href={profilePath(person.callsign)} prefetch={false} size="lg" variant="nav">
          {identity}
          <ChevronIcon />
          <NavPending />
        </ButtonLink>
      </li>
    );
  }
  if (person.x_handle) {
    return (
      <li>
        <ButtonLink className={styles.person} href={`https://x.com/${encodeURIComponent(person.x_handle)}`} prefetch={false} rel="noopener noreferrer" size="lg" target="_blank" variant="nav">
          {identity}
          <span className="sr"> (opens X in a new tab)</span>
          <ExternalIcon />
        </ButtonLink>
      </li>
    );
  }
  return <li tabIndex={-1}><div className={styles.person}>{identity}</div></li>;
}

/** People rows before the first read: the real row's avatar, two lines and height. */
function InviteeRowsSkeleton() {
  return (
    <SkeletonRegion className={styles.list} label="Loading people you invited">
      {[0, 1, 2].map((row) => (
        <div aria-hidden="true" className={styles.person} key={row}>
          <SkeletonBox className={styles.avatarSkeleton} round />
          <span className={styles.identity}>
            <span className={styles.name}><SkeletonText>Blast member</SkeletonText></span>
            <span><SkeletonText>Joined 12 Dec</SkeletonText></span>
          </span>
        </div>
      ))}
    </SkeletonRegion>
  );
}

/** The section and its title; empty, it is the same framed empty state as Payments beside it, so the two boxes match. */
function InviteesSection({ empty, children }: Readonly<{ empty: boolean; children: ReactNode }>) {
  return (
    <section aria-labelledby="invitees-title" data-invitees-empty={empty ? "" : undefined}>
      <h2 className={styles.heading} id="invitees-title">People you invited</h2>
      {empty ? <EmptyState framed icon={<PeopleIcon />} title="No invites yet">Share your invite link to bring a friend to Blast.</EmptyState> : children}
    </section>
  );
}

/** `callsign` is null while the session is still answering: the section in skeleton, no read yet. */
export function InviteesList({ callsign, getAccessToken }: Readonly<{
  callsign: string | null;
  getAccessToken: () => Promise<string | null>;
}>) {
  const [requestedMore, setRequestedMore] = useState(false);
  const rows = useRef<HTMLUListElement>(null);
  const focusTrigger = useRef<HTMLButtonElement>(null);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const list = useInfiniteQuery({
    queryKey: queryKeys.me.invitees(callsign ?? ""),
    enabled: callsign !== null,
    staleTime: VIEWER_STALE_MS,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => unwrapApiResult(await callSocialApi(
      { getAccessToken, signal },
      pageParam ? `${REFERRAL_INVITEES_PATH}?cursor=${encodeURIComponent(pageParam)}` : REFERRAL_INVITEES_PATH,
      { method: "GET" },
      referralInviteesSchema,
    )),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  }, useAppQueryClient());
  const people = [...new Map(list.data?.pages.flatMap(({ invitees }) => invitees.map((person) => [person.id, person]))).values()];
  const canLoadMore = list.hasNextPage && !list.isFetching && !list.isError;

  useEffect(() => {
    const trigger = focusTrigger.current;
    if (!trigger || focusIndex === null || people.length <= focusIndex) return;
    focusTrigger.current = null;
    const active = document.activeElement;
    if (active === trigger || (!trigger.isConnected && active === document.body)) {
      const row = rows.current?.children.item(focusIndex);
      if (row instanceof HTMLElement) (row.querySelector("a") ?? row).focus();
    }
  }, [focusIndex, people.length]);

  async function loadMore(trigger: HTMLButtonElement) {
    const followFocus = document.activeElement === trigger;
    setRequestedMore(true);
    const result = await list.fetchNextPage({ cancelRefetch: false });
    if (followFocus && result.isSuccess && result.data?.pages.at(-1)?.invitees.some(
      ({ id }) => !people.some((person) => person.id === id),
    )) {
      focusTrigger.current = trigger;
      setFocusIndex(people.length);
    }
  }

  return (
    <InviteesSection empty={people.length === 0 && list.isSuccess}>
      <div className={clsx("card", styles.people)}>
        {list.isPending ? <InviteeRowsSkeleton /> : null}
        {people.length > 0 ? (
          <ul aria-label="People you invited" className={styles.list} ref={rows} role="list">
            {people.map((person) => <InviteeRow key={person.id} person={person} />)}
          </ul>
        ) : null}
        {list.isError ? (
          <EmptyState
            action={<Button loading={list.isFetching} loadingLabel="Retrying invites" onClick={(event) => void (list.isFetchNextPageError ? loadMore(event.currentTarget) : list.refetch())}>Try again</Button>}
            compact
            role="alert"
            title={INVITEES_UNAVAILABLE}
          >
            <DiagnosticCode generic={INVITEES_UNAVAILABLE} message={publicErrorMessage(list.error, INVITEES_UNAVAILABLE)} />
          </EmptyState>
        ) : null}
        {list.hasNextPage || requestedMore ? (
          <div className={styles.footer}>
            <Button
              aria-disabled={!canLoadMore}
              focusableDisabled
              loading={list.isFetchingNextPage}
              loadingLabel="Loading more invites"
              onClick={(event) => {
                if (canLoadMore) void loadMore(event.currentTarget);
              }}
              size="lg"
              variant="ghost"
            >
              {list.hasNextPage ? "Load more" : "All invites loaded"}
            </Button>
          </div>
        ) : null}
      </div>
    </InviteesSection>
  );
}
