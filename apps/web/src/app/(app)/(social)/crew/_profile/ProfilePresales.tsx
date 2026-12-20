"use client";

import { shortAddress } from "@blast/core/web/format.ts";
import { usePresaleClaims } from "#web/components/social/claim/ClaimButton.tsx";
import { useShellClaimPath } from "#web/components/social/feed-ui/shell-bridge.tsx";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { Sparkline } from "#web/components/charts/MarketSparkline.tsx";
import { sparkOf, usePrice } from "#web/components/social/prices/price-client.ts";

import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { useState } from "react";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { BackedPresales } from "#web/components/presale-pages/BackedPresales.tsx";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { PositionsList } from "#web/components/social/portfolio/HoldingsLists.tsx";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { PresaleRowsSkeleton } from "#web/components/presale-pages/PresalesSkeleton.tsx";
import { WatchlistCard } from "#web/components/social/watchlist/WatchlistCard.tsx";
import { CallsList, CreatedPresalesList } from "#web/components/blast-ui/blocks/profile/PresaleRows.tsx";
import { RecordGroup } from "#web/components/blast-ui/blocks/profile/RecordGroup.tsx";
import { backedTogether, inRightNowOf, ownInRightNow, trackTiles } from "#web/components/social/profile/profile-model.ts";
import { useAmountsHidden, useMePresales, useProfileCalls } from "#web/components/social/profile/use-profile-data.ts";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";

const VIEWS = [{ value: "backed", label: "Backed" }, { value: "created", label: "Created" }, { value: "record", label: "Record" }, { value: "saved", label: "Following" }] as const;

/** View-only backings: every linked wallet, or one that isn't active. */
function OtherBackings({ nowMs, wallet }: Readonly<{ nowMs: number; wallet?: string }>) {
  const me = useMePresales(true, true, wallet);
  const hidden = useAmountsHidden();
  if (me.status === "error") return <ClaimsLoadError title="Backed presales unavailable" message={me.message} retry={me.retry} />;
  // The same rows Backed shows for the active wallet while it reads.
  if (me.status !== "ready") return <PresaleRowsSkeleton />;
  return <PositionsList hidden={hidden} nowMs={nowMs} positions={me.value.positions} />;
}

function Backings({ nowMs }: Readonly<{ nowMs: number }>) {
  const { account } = useSocialAccount();
  const [view, setView] = useState("active");
  useListContent("profile:backings", view, setView, { restoreOnMount: true });
  const active = usePresaleClaims(useShellClaimPath()).wallet;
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
    {shown === "active" ? <BackedPresales now={nowMs} /> : <OtherBackings key={shown} nowMs={nowMs} wallet={shown === "all" ? undefined : shown} />}
  </>;
}

export function Created() {
  const me = useMePresales();
  return <CreatedPresalesList presales={me.status === "ready" ? { status: "ready", value: me.value.created } : me} onRetry={me.retry} />;
}

function RecordList({ preview, callsign, nowMs, own }: Readonly<{ preview?: boolean; callsign: string; nowMs: number; own: boolean }>) {
  const me = useMePresales(!preview, true);
  const calls = useProfileCalls(callsign, null);
  const hidden = useAmountsHidden();
  if (!own && calls.status === "ready" && !calls.value.calls.length) return <div className={styles.profilePair}>No presales</div>;
  return <>
    {calls.status === "ready" ? <div className={styles.profilePair}>
      {trackTiles(calls.value.track_record).map(tile => <span key={tile.label}>{tile.label} <b>{tile.value}</b></span>)}
    </div> : null}
    {own && me.status === "ready" ? <RecordGroup title="In right now" rows={ownInRightNow(me.value.positions, nowMs, hidden)} /> : null}
    {me.status === "error" ? <ClaimsLoadError title="Your presales unavailable" message={me.message} retry={me.retry} /> : null}
    {!own && !hidden && calls.status === "ready" ? <RecordGroup title="In right now" rows={inRightNowOf(calls.value.calls, nowMs)} /> : null}
    {!hidden && !own && calls.status === "ready" && me.status === "ready" ?
      <RecordGroup title="Backed together" rows={backedTogether("@" + callsign, me.value.positions, calls.value.calls, false)} /> : null}
    <div className={styles.profilePair}><b>Public activity</b></div>
    <CallsList spark={(presaleId, up) => <CallSpark presaleId={presaleId} up={up} />} calls={calls} onRetry={calls.retry} hidden={hidden} />
  </>;
}

export default function ProfilePresales({ preview, callsign, nowMs, own }: Readonly<{ preview?: boolean; callsign: string; nowMs: number; own: boolean }>) {
  const [view, setView] = useState<(typeof VIEWS)[number]["value"]>("backed");
  useListContent("profile:presales:" + callsign, view, setView, { restoreOnMount: true });
  if (!own) return <RecordList preview={preview} callsign={callsign} nowMs={nowMs} own={own} />;
  return <>
    <div className={styles.toolRow}>
      <Seg className={toolbar.control} aria-label="Your presales" items={VIEWS} fit value={view} onValueChange={setView} />
    </div>
    {view === "created" ? <Created /> : null}
    {view === "record" ? <RecordList callsign={callsign} nowMs={nowMs} own={own} /> : null}
    {view === "saved" ? <WatchlistCard nowMs={nowMs} /> : null}
    {view === "backed" ? <Backings nowMs={nowMs} /> : null}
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
