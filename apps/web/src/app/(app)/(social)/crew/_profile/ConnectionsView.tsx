"use client";

import { useEffect, useRef, useState } from "react";
import { connectionsPagePath, type ConnectionAccount, type ConnectionTab } from "@blast/core/web/contracts/connections.ts";
import type { SocialProfile } from "@blast/core/web/contracts/profiles.ts";
import { personName } from "@blast/core/web/format.ts";
import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { DataList, DataRow, MissingRows, NoMatches } from "#web/components/blast-ui/DataList.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PeopleIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { carryLists, savedListContent, useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { MoreRows } from "#web/components/blast-ui/MoreRows.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { BackBar } from "#web/components/blast-ui/PageBack.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { readAgain } from "#web/components/blast-ui/reads-on.ts";
import { CONNECTIONS, connectionList, connectionSearchName } from "#web/components/social/profile/connection-list.ts";
import { ConnectionTabs } from "#web/components/social/profile/ConnectionTabs.tsx";
import { Avatar } from "#web/components/social/profile/parts.tsx";
import { useConnectionCounts, useConnections, usePrefetchConnections } from "#web/components/social/profile/use-connections.ts";
import { useIsOwnProfile } from "#web/components/social/profile/use-profile-data.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useViewerFollowsYou, useViewerStateStore } from "#web/components/social/ViewerState.tsx";
import { diagnosticMessage, PublicError } from "#web/lib/errors.ts";
import { scheduleDelay } from "#web/lib/schedule-delay.ts";
import { ProfileFollow } from "./ProfileFollow.tsx";

const SEARCH_MAX = 80;
const isGone = (error: unknown) => error instanceof PublicError && error.code === "not_found";

/** Who follows someone, and whom they follow: the Profile's list, one page for both. */
export function ConnectionsView({ profile, tab }: Readonly<{ profile: SocialProfile; tab: ConnectionTab }>) {
  const { callsign } = profile;
  const own = useIsOwnProfile(callsign);
  const viewer = useSocialViewer();
  const [selection, setSelection] = useState({ route: tab, selected: tab });
  if (selection.route !== tab) setSelection({ route: tab, selected: tab });
  const activeTab = selection.route === tab ? selection.selected : tab;
  const prefetch = usePrefetchConnections(callsign);
  const [visit, setVisit] = useState(0);
  const [search, setSearch] = useState("");
  const [q, setQuery] = useState("");
  const look = (text: string) => {
    setSearch(text);
    setQuery(text.trim());
  };
  const searchOf = (list: ConnectionTab) => "connections:" + callsign + ":" + list;
  useListContent(searchOf(activeTab), search, look, { restoreOnMount: true });
  useEffect(() => scheduleDelay(() => setQuery(search.trim()), 200), [search]);
  const query = useConnections(callsign, activeTab, q);
  const counts = useConnectionCounts(callsign);
  const gone = isGone(query.error) || isGone(counts.error);
  const list = connectionList(activeTab);
  return <>
    <BackBar href={profilePath(callsign)} label={`@${callsign}`} />
    <PageHeader title={CONNECTIONS[activeTab]} sub={personName(profile, "@")}
      actions={!gone && counts.isError ? <KitButton onClick={() => void counts.refetch()} size="sm" variant="text">Retry counts</KitButton> : null} />
    <ConnectionTabs callsign={callsign} tab={activeTab} counts={gone ? undefined : counts.data} countsLoading={!gone && counts.isLoading} prefetch={prefetch} select={selected => {
      setSelection({ route: tab, selected });
      setVisit(count => count + 1);
      // Each list keeps its own search, though each opens as a page of its own.
      carryLists(connectionsPagePath(callsign, selected));
      look(savedListContent<string>(searchOf(selected)) ?? "");
    }} />
    {gone ? <DataList {...list} itemKey={() => ""} items={[]} row={() => null}
      empty={<EmptyState icon={<PeopleIcon />} title="This account is gone">Its connections are no longer on Blast.</EmptyState>} />
      : <ConnectionList own={own} q={q} query={query} search={search} setSearch={setSearch} clear={() => look("")} tab={activeTab}
        visit={[callsign, viewer.signedIn ? viewer.callsign : "visitor", activeTab, visit].join(":")} />}
  </>;
}

type Place = Readonly<{ account: ConnectionAccount; index: number }>;
type Held = Place & Readonly<{ removed: boolean }>;
const NONE_HELD: ReadonlyMap<string, Held> = new Map();

/** Someone just unfollowed keeps their place until the reader leaves the list, so Undo stays under the finger. */
function withHeld(accounts: ReadonlyMap<string, ConnectionAccount>, held: ReadonlyMap<string, Held>, q: string) {
  const rows = [...accounts.values()].filter(account => !held.has(account.callsign));
  const term = q.replace(/^@/, "").toLowerCase();
  for (const { account, index } of [...held.values()].sort((a, b) => a.index - b.index)) {
    if (term && !account.callsign.toLowerCase().includes(term) && !account.display_name?.toLowerCase().includes(term)) continue;
    rows.splice(Math.min(index, rows.length), 0, accounts.get(account.callsign) ?? account);
  }
  return rows;
}

/** The rows held on this visit. Another tab, person or viewer starts with none, and coming back does too. */
function useHeldRows(visit: string, watched: boolean, accounts: ReadonlyMap<string, ConnectionAccount>, q: string) {
  const store = useViewerStateStore();
  const [state, setState] = useState({ visit, held: NONE_HELD });
  if (state.visit !== visit) setState({ visit, held: NONE_HELD });
  const held = state.visit === visit ? state.held : NONE_HELD;
  const rows = withHeld(accounts, held, q);
  // Where each person stood. A search may take the row away before the unfollow is answered.
  const seen = useRef({ visit, places: new Map<string, Place>() });
  useEffect(() => {
    if (seen.current.visit !== visit) seen.current = { visit, places: new Map() };
    const { places } = seen.current;
    for (const [index, account] of rows.entries()) {
      if (!q || !places.has(account.callsign)) places.set(account.callsign, { account, index });
    }
  }, [rows, q, visit]);
  useEffect(() => {
    if (!watched || !store) return;
    return store.subscribeFollowWrites((target, following) => {
      const place = target.kind === "account" ? seen.current.places.get(target.callsign) : undefined;
      if (!place) return;
      setState(now => {
        const before = now.visit === visit ? now.held : NONE_HELD;
        const row = { ...(before.get(place.account.callsign) ?? place), removed: !following };
        return { visit, held: new Map(before).set(place.account.callsign, row) };
      });
    });
  }, [store, watched, visit]);
  return { rows, isRemoved: (callsign: string) => held.get(callsign)?.removed ?? false };
}

function ConnectionList({ query, tab, q, search, setSearch, clear, own, visit }: Readonly<{
  query: ReturnType<typeof useConnections>; tab: ConnectionTab; q: string; search: string; setSearch: (text: string) => void; clear: () => void; own: boolean;
  /** Names this look at the list: whose it is, who reads it, which tab, and how often it was opened. */
  visit: string;
}>) {
  const viewer = useSocialViewer();
  const ownFollowing = own && tab === "following";
  const accounts = new Map(query.data?.pages.flatMap(page => page.accounts).map(account => [account.callsign, account]));
  const { rows, isRemoved } = useHeldRows(visit, ownFollowing, accounts, q);
  // A page that failed at the end has its own retry there.
  const stale = query.isError && !query.isFetchNextPageError && rows.length > 0;
  const reread = () => readAgain(query);
  let empty = <EmptyState icon={<PeopleIcon />} title={tab === "followers" ? "No followers yet" : "Not following anyone yet"} />;
  if (query.isError) empty = <ActivityError title="This list couldn’t load" retry={reread}>
    {diagnosticMessage("Check your connection and try again.", query.error instanceof PublicError ? query.error : { code: "network_unavailable" })}
  </ActivityError>;
  else if (q) empty = <NoMatches what="people" onClear={clear} />;
  return <DataList
    {...connectionList(tab)}
    empty={empty}
    end={stale || query.hasNextPage ? <>
      {stale ? <MissingRows text="New people could not load." retry={reread} /> : null}
      {query.hasNextPage ? <MoreRows key={visit + q} query={query} /> : null}
    </> : undefined}
    itemKey={account => account.callsign}
    items={rows}
    pending={query.isPending || search.trim() !== q}
    row={account => <ConnectionRow
      account={account}
      followingHint={ownFollowing ? !isRemoved(account.callsign) : undefined}
      removed={isRemoved(account.callsign)}
      // Everyone in your own followers follows you.
      relation={!(own && tab === "followers")}
      you={viewer.signedIn && viewer.callsign === account.callsign}
    />}
    search={{ placeholder: connectionSearchName(tab), value: search, onChange: text => setSearch(text.slice(0, SEARCH_MAX)) }}
    virtual
  />;
}

function ConnectionRow({ account, you, removed, relation, followingHint }: Readonly<{ account: ConnectionAccount; you: boolean; removed: boolean; relation: boolean; followingHint?: boolean }>) {
  const { callsign } = account;
  const followsYou = useViewerFollowsYou(callsign) && relation;
  const handle = "@" + callsign;
  const name = personName(account, "@");
  let note = followsYou ? "Follows you" : null;
  if (you) note = "You";
  // Without a name the handle is the title, so the line under it does not say it again.
  const facts = [name === handle ? null : handle, note].filter(Boolean).join(" · ");
  return <DataRow
    action={you ? null : <ProfileFollow callsign={callsign} undo={removed} followingHint={followingHint} />}
    href={profilePath(callsign)}
    // Two people may share a name; their handles never match.
    label={name === handle ? undefined : `${name} ${handle}`}
    mark={<Avatar seed={callsign} url={account.avatar_url} size={40} />}
    name={name}
    // One line on a phone: what just changed speaks alone.
    sub={removed ? "No longer following" : facts}
    verified={account.verified ? "account" : false}
  />;
}
