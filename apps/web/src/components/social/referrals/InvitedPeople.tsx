"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { REFERRAL_INVITEES_PATH, referralInviteesSchema, type ReferralInvitee } from "@blast/core/modules/social/referrals/contracts.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { INVITE_COLUMNS, INVITE_LABELS } from "#web/components/blast-ui/blocks/profile/tool-tabs.ts";
import { DataList, DataRow, MissingRows, NoMatches, RowTime } from "#web/components/blast-ui/DataList.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PeopleIcon } from "#web/components/blast-ui/Icons.tsx";
import { MoreRows } from "#web/components/blast-ui/MoreRows.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { readAgain } from "#web/components/blast-ui/reads-on.ts";
import { useListSearch } from "#web/components/blast-ui/use-list-search.ts";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { unwrapApiResult, VIEWER_STALE_MS } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { Avatar } from "../profile/parts.tsx";

const UNAVAILABLE = "Invites couldn’t load";

/** A row opens the Blast profile. Someone who has not picked a callsign yet has none: their row says so and its arrow opens X. */
function PersonRow({ person, now }: Readonly<{ person: ReferralInvitee; now: number }>) {
  const { callsign, display_name: name, x_handle: x, joined_at_ms: joined } = person;
  const onX = !callsign && x ? "@" + x : null;
  const handle = callsign ? "@" + callsign : onX;
  // Without a name the handle is the title, so the line under it does not say it again.
  const under = name ? handle : null;
  return <DataRow
    action={onX ? <TransactionLink href={"https://x.com/" + encodeURIComponent(onX.slice(1))} label={`Open ${onX} on X`} /> : null}
    href={callsign ? profilePath(callsign) : undefined}
    label={under ? `${name} ${under}` : undefined}
    mark={<Avatar seed={callsign ?? person.id} url={person.avatar_url} size={40} />}
    name={name ?? handle ?? "Blast member"}
    sub={onX ? [under, "on X"].filter(Boolean).join(" ") : under}
    value={joined === undefined ? NO_VALUE : <RowTime at={joined} now={now} />}
  />;
}

/** Everyone who joined through the account's link. */
export function InvitedPeople({ callsign, getAccessToken }: Readonly<{ callsign: string; getAccessToken: () => Promise<string | null> }>) {
  const now = useChartClock(30_000, true);
  const { field, matches, clear } = useListSearch("profile:invites:people:" + callsign, INVITE_LABELS.people);
  const invitees = useInfiniteQuery({
    queryKey: queryKeys.me.invitees(callsign),
    staleTime: VIEWER_STALE_MS,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => unwrapApiResult(await callSocialApi(
      { getAccessToken, signal },
      pageParam ? `${REFERRAL_INVITEES_PATH}?cursor=${encodeURIComponent(pageParam)}` : REFERRAL_INVITEES_PATH,
      { method: "GET" },
      referralInviteesSchema,
    )),
    getNextPageParam: page => page.next_cursor ?? undefined,
  }, useAppQueryClient());
  const people = [...new Map(invitees.data?.pages.flatMap(page => page.invitees.map(person => [person.id, person]))).values()];
  const pending = invitees.isPending || now === null;
  // A page that failed at the end has its own retry there.
  const stale = invitees.isError && !invitees.isFetchNextPageError && people.length > 0;
  const reread = () => readAgain(invitees);
  let empty = <EmptyState icon={<PeopleIcon />} title="No invites yet" />;
  if (people.length) empty = <NoMatches what="people" onClear={clear} />;
  else if (invitees.isError) empty = <ActivityError title={UNAVAILABLE} retry={reread}>
    <DiagnosticCode generic={UNAVAILABLE} message={publicErrorMessage(invitees.error, UNAVAILABLE)} /></ActivityError>;
  return <DataList
    action
    columns={INVITE_COLUMNS.people}
    empty={empty}
    end={stale || invitees.hasNextPage ? <>
      {stale ? <MissingRows text="New invites could not load." retry={reread} /> : null}
      {invitees.hasNextPage ? <MoreRows query={invitees} /> : null}
    </> : undefined}
    itemKey={person => person.id}
    items={people.filter(({ callsign: handle, display_name: name, x_handle: x }) => matches(handle, name, x))}
    label={INVITE_LABELS.people}
    pending={pending}
    row={person => <PersonRow now={now ?? 0} person={person} />}
    search={field(!pending)}
    virtual
  />;
}
