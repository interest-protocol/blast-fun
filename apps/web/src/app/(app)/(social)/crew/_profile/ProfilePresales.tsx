"use client";

import { shortAddress } from "@blast/core/web/format.ts";
import { usePresaleClaims } from "#web/components/social/claim/ClaimButton.tsx";
import { useShellClaimPath } from "#web/components/social/feed-ui/shell-bridge.tsx";

import list from "#web/components/blast-ui/blocks/profile/HistoryRow.module.css";
import { Sparkline } from "#web/components/charts/MarketSparkline.tsx";
import { sparkOf, usePrice } from "#web/components/social/prices/price-client.ts";

import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { useState } from "react";
import { UnderlineTabs } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { PositionsList } from "#web/components/social/portfolio/HoldingsLists.tsx";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { WatchlistCard } from "#web/components/social/watchlist/WatchlistCard.tsx";
import { CallsList, CreatedPresalesList, PresaleListSkeleton } from "#web/components/blast-ui/blocks/profile/PresaleRows.tsx";
import { RecordGroup } from "#web/components/blast-ui/blocks/profile/RecordGroup.tsx";
import { backedTogether, inRightNowOf, ownInRightNow } from "#web/components/social/profile/profile-model.ts";
import { useAmountsHidden, useMePresales, useProfileCalls } from "#web/components/social/profile/use-profile-data.ts";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";

const VIEWS = ["backed", "created", "record", "saved"] as const;
const NAMES = { backed: "Backed", created: "Created", record: "Record", saved: "Following" };

function Backings({ nowMs }: Readonly<{ nowMs: number }>) {
  const { account } = useSocialAccount();
  const [view, setView] = useState("active");
  useListContent("profile:backings", view, setView, { restoreOnMount: true });
  const claims = usePresaleClaims(useShellClaimPath(), { toastRefusals: true });
  const active = claims.wallet;
  const others = account?.wallets.map(item => item.address).filter(address => address !== active) ?? [];
  const multiple = others.length > 0;
  // A wallet that is no longer linked falls back to the active one.
  const shown = view === "all" || others.includes(view) ? view : "active";
  return <>
    {multiple ? <div className={styles.toolRow}>
      <SelectField aria-label="Backed presales by wallet" value={shown} onChange={event => setView(event.target.value)}>
        <option value="active">Active wallet{active ? " · " + shortAddress(active) : ""}</option>
        {others.map(address => <option key={address} value={address}>{shortAddress(address)} · View only</option>)}
        <option value="all">All wallets · View only</option>
      </SelectField>
    </div> : null}
    <BackedRows key={shown} view={shown} claims={claims} nowMs={nowMs} />
  </>;
}

function BackedRows({ view, claims, nowMs }: Readonly<{
  view: string; claims: ReturnType<typeof usePresaleClaims>; nowMs: number;
}>) {
  const hidden = useAmountsHidden();
  const wallet = view === "active" ? claims.wallet ?? undefined : view === "all" ? undefined : view;
  const me = useMePresales(!claims.walletPending, true, wallet);
  if (claims.walletPending || me.status === "loading" || me.status === "none") {
    return <PresaleListSkeleton label="Loading backed presales" />;
  }
  if (me.status === "error") return <ClaimsLoadError title="Backed presales unavailable" message={me.message} retry={me.retry} />;
  return <PositionsList profile claims={view === "active" ? claims : undefined} hidden={hidden} nowMs={nowMs} positions={me.value.positions} />;
}

export function Created() {
  const me = useMePresales();
  return <CreatedPresalesList presales={me.status === "ready" ? { status: "ready", value: me.value.created } : me} onRetry={me.retry} />;
}

function RecordList({ preview, callsign, nowMs, own }: Readonly<{ preview?: boolean; callsign: string; nowMs: number; own: boolean }>) {
  const me = useMePresales(!preview, true);
  const calls = useProfileCalls(callsign, null);
  const hidden = useAmountsHidden();
  return <>
    {own && me.status === "ready" ? <RecordGroup title="In right now" detail="Backed" rows={ownInRightNow(me.value.positions, nowMs, hidden)} /> : null}
    {me.status === "error" ? <ClaimsLoadError title="Your presales unavailable" message={me.message} retry={me.retry} /> : null}
    {!own && !hidden && calls.status === "ready" ? <RecordGroup title="In right now" detail="Backed" rows={inRightNowOf(calls.value.calls, nowMs)} /> : null}
    {!hidden && !own && calls.status === "ready" && me.status === "ready" ?
      <RecordGroup title="Backed together" detail="Result" rows={backedTogether("@" + callsign, me.value.positions, calls.value.calls, false)} /> : null}
    <CallsList spark={(presaleId, up) => <CallSpark presaleId={presaleId} up={up} />} calls={calls} onRetry={calls.retry} hidden={hidden} />
  </>;
}

export default function ProfilePresales({ preview, callsign, nowMs, own }: Readonly<{ preview?: boolean; callsign: string; nowMs: number; own: boolean }>) {
  const [view, setView] = useState<(typeof VIEWS)[number]>("backed");
  useListContent("profile:presales:" + callsign, view, setView, { restoreOnMount: true });
  if (!own) return <RecordList preview={preview} callsign={callsign} nowMs={nowMs} own={own} />;
  return <>
    <UnderlineTabs className={list.tabs} label="Your presales" tabs={VIEWS} names={NAMES} tab={view} onTab={setView} panelGroup="presales" />
    {VIEWS.map(id => <div key={id} role="tabpanel" hidden={id !== view} id={`presales-${id}-panel`} aria-labelledby={`presales-${id}`}>
      {id === view && <>
        {id === "created" && <Created />}
        {id === "record" && <RecordList callsign={callsign} nowMs={nowMs} own={own} />}
        {id === "saved" && <WatchlistCard profile nowMs={nowMs} />}
        {id === "backed" && <Backings nowMs={nowMs} />}
      </>}
    </div>)}
  </>;
}

/**
 * A trading call's line since launch, read with the rest of the page's calls
 * in one request. Its 89×28 place is kept while the line loads or when the
 * coin has no history, so the row never moves.
 */
function CallSpark({ presaleId, up }: Readonly<{ presaleId: string; up: boolean }>) {
  const price = usePrice({ presaleId, window: "launch" });
  return <Sparkline className={styles.spark} height={28} points={sparkOf(price)} slot="profile-call-sparkline" up={up} width={89} />;
}
