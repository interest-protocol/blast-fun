"use client";

import { useState, type ReactNode } from "react";
import { HIDDEN_AMOUNT, shortAddress } from "@blast/core/web/format.ts";
import type { MePresalePosition, ProfileCall, ProfilePresale } from "@blast/core/web/contracts/profile-page.ts";
import { ActivityError, EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { callFigures, presaleCoin, rowMoney, STATUS_LABELS } from "#web/components/blast-ui/blocks/profile/presale-row-model.ts";
import { PRESALE_COLUMNS, PRESALE_NAMES, PRESALE_TABS, type PresaleTab } from "#web/components/blast-ui/blocks/profile/tool-tabs.ts";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList, MissingRows, NoMatches } from "#web/components/blast-ui/DataList.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { PageTabs } from "#web/components/blast-ui/PageTabs.tsx";
import { readAgain } from "#web/components/blast-ui/reads-on.ts";
import { useListSearch } from "#web/components/blast-ui/use-list-search.ts";
import { usePresaleClaims } from "#web/components/social/claim/ClaimButton.tsx";
import { useShellClaimPath } from "#web/components/social/feed-ui/shell-bridge.tsx";
import { PositionRow } from "#web/components/social/portfolio/HoldingsLists.tsx";
import { useAmountsHidden, useMePresales, useProfileCalls } from "#web/components/social/profile/use-profile-data.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";
import { FollowingPresales } from "#web/components/social/watchlist/FollowingPresales.tsx";

function ReadError({ title, message, retry }: Readonly<{ title: string; message?: string; retry?: () => unknown }>) {
  return <ActivityError title={title} retry={retry}>{message ? <DiagnosticText message={message} /> : null}</ActivityError>;
}

/** What a search looks through on one presale. */
const wordsOf = ({ symbol, name, presale_id }: ProfilePresale) => [symbol, name, presale_id];

/** Whose backings show: the active wallet can claim, the others are to look at. */
function useBackingWallet() {
  const { account } = useSocialAccount();
  const [view, setView] = useState("active");
  useListContent("profile:backings", view, setView, { restoreOnMount: true });
  const claims = usePresaleClaims(useShellClaimPath(), { toastRefusals: true });
  // Known without the claims, which some pages do not have.
  const wallet = useActiveWallet();
  const active = wallet.wallet?.address ?? undefined;
  const others = account?.wallets.map(item => item.address).filter(address => address !== active) ?? [];
  // A wallet that is no longer linked falls back to the active one.
  const shown = view === "all" || others.includes(view) ? view : "active";
  const picker = others.length > 0 ? <SelectField aria-label="Backed presales by wallet" value={shown} variant="toolbar" onChange={event => setView(event.target.value)}>
    <option value="active">Active wallet{active ? " · " + shortAddress(active) : ""}</option>
    {others.map(address => <option key={address} value={address}>{shortAddress(address)} · View only</option>)}
    <option value="all">All wallets · View only</option>
  </SelectField> : null;
  const address = shown === "active" ? active : shown;
  return {
    picker,
    // Only a chosen "All wallets" reads without an address: the server then answers for every linked one.
    wallet: shown === "all" ? undefined : address,
    ready: shown !== "active" || active !== undefined,
    waiting: shown === "active" && wallet.isPending,
    failed: shown === "active" && !active && wallet.isError,
    none: shown === "active" && !active,
    retry: () => readAgain(wallet),
    claims: shown === "active" ? claims : undefined,
  };
}

function Backed({ nowMs }: Readonly<{ nowMs: number }>) {
  const { claims, picker, ...backing } = useBackingWallet();
  const me = useMePresales(backing.ready, true, backing.wallet);
  const { field, matches, searching, clear } = useListSearch("profile:presales:backed", "Backed presales");
  const hidden = useAmountsHidden();
  const pending = backing.waiting || (backing.ready && (me.status === "loading" || me.status === "none"));
  const positions = me.status === "ready" ? me.value.positions : [];
  let empty = <EmptyActivity title="No backed presales yet" />;
  if (backing.failed) empty = <ReadError title="Your wallet couldn’t load" retry={backing.retry} />;
  else if (backing.none) empty = <EmptyState title="Connect a wallet to see your backed presales" />;
  else if (me.status === "error") empty = <ReadError title="Backed presales couldn’t load" message={me.message} retry={me.retry} />;
  else if (searching && positions.length) empty = <NoMatches what="presales" onClear={clear} />;
  return <DataList action columns={PRESALE_COLUMNS.backed} empty={empty} filter={picker} label="Backed presales" pending={pending} search={pending || positions.length ? field(!pending) : undefined}
    items={positions.filter(({ presale }) => matches(...wordsOf(presale)))} itemKey={({ presale }) => presale.presale_id}
    row={position => <PositionRow claims={claims} hidden={hidden} nowMs={nowMs} position={position} />} />;
}

function CreatedRow({ presale }: Readonly<{ presale: ProfilePresale }>) {
  return <CoinRow {...presaleCoin(presale)} note={STATUS_LABELS[presale.status]} sub={presale.name} value={presale.fill_pct + "%"} />;
}

function Created() {
  const me = useMePresales();
  const { field, matches, searching, clear } = useListSearch("profile:presales:created", "Created presales");
  const pending = me.status === "loading" || me.status === "none";
  const created = me.status === "ready" ? me.value.created : [];
  let empty = <EmptyActivity title="No created presales yet" />;
  if (me.status === "error") empty = <ReadError title="Created presales couldn’t load" message={me.message} retry={me.retry} />;
  else if (searching && created.length) empty = <NoMatches what="presales" onClear={clear} />;
  return <DataList columns={PRESALE_COLUMNS.created} empty={empty} label="Created presales" pending={pending} search={field(!pending)}
    items={created.filter(presale => matches(...wordsOf(presale)))} itemKey={presale => presale.presale_id}
    row={presale => <CreatedRow presale={presale} />} />;
}

type Entry = Readonly<{ presale: ProfilePresale; row: ReactNode }>;

/** Still raising: how full it is and what is in it. */
function openEntry({ presale, committed_usd, committed_atoms }: MePresalePosition, hidden: boolean): Entry {
  const paid = hidden ? HIDDEN_AMOUNT : rowMoney(presale, committed_usd, committed_atoms);
  return { presale, row: <CoinRow {...presaleCoin(presale)} note={paid} sub={`${presale.fill_pct}% filled`} value={STATUS_LABELS[presale.status]} /> };
}

/** How a backed coin did since, or what its presale came to. */
function callEntry(call: ProfileCall, hidden: boolean): Entry {
  const { presale } = call;
  const { paid, prices, result } = callFigures(call);
  const why = call.why?.trim();
  return { presale, row: <CoinRow {...presaleCoin(presale)} note={hidden ? HIDDEN_AMOUNT : paid} tone={result?.tone}
    sub={why ? <span title={why}>{why}</span> : hidden ? presale.name : prices ?? presale.name} value={result?.text ?? STATUS_LABELS[presale.status]} /> };
}

/** What is still open first, then every presale others can see this account in. */
function Record({ callsign }: Readonly<{ callsign: string }>) {
  const me = useMePresales(true, true);
  const calls = useProfileCalls(callsign, null);
  const hidden = useAmountsHidden();
  const { field, matches, searching, clear } = useListSearch("profile:presales:record", "Presale record");
  const running = me.status === "ready" ? me.value.positions.filter(position => position.status === "open") : [];
  const open = new Set(running.map(({ presale }) => presale.presale_id));
  const past = calls.status === "ready" ? calls.value.calls.filter(({ presale }) => !open.has(presale.presale_id)) : [];
  const all = [...running.map(position => openEntry(position, hidden)), ...past.map(call => callEntry(call, hidden))];
  const failed = [me, calls].filter(read => read.status === "error");
  const pending = [me, calls].some(read => read.status === "loading" || read.status === "none");
  const retry = () => Promise.all(failed.map(read => read.retry()));
  let empty = <EmptyActivity title="No presale record yet" />;
  if (all.length) empty = <NoMatches what="presales" onClear={searching ? clear : undefined} />;
  else if (failed.length) empty = <ReadError title="Presale record couldn’t load" message={failed.find(read => read.status === "error")?.message} retry={retry} />;
  return <DataList columns={PRESALE_COLUMNS.record} empty={empty} label="Presale record" pending={pending} search={field(!pending)}
    items={all.filter(({ presale }) => matches(...wordsOf(presale)))} itemKey={({ presale }) => presale.presale_id} row={entry => entry.row}
    end={failed.length > 0 && all.length > 0 ? <MissingRows retry={retry} /> : undefined} virtual={all.length > 60} />;
}

/** The account's own presales: what it backed, made, is known for, and follows. */
export default function ProfilePresales({ callsign, nowMs }: Readonly<{ callsign: string; nowMs: number }>) {
  const [tab, setTab] = useState<PresaleTab>("backed");
  useListContent("profile:presales:" + callsign, tab, setTab, { restoreOnMount: true });
  return <PageTabs group="presales" label="Your presales" names={PRESALE_NAMES} onTab={setTab} tab={tab} tabs={PRESALE_TABS}>
    {tab === "backed" ? <Backed nowMs={nowMs} /> : null}
    {tab === "created" ? <Created /> : null}
    {tab === "record" ? <Record callsign={callsign} /> : null}
    {tab === "saved" ? <FollowingPresales nowMs={nowMs} /> : null}
  </PageTabs>;
}
