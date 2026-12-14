"use client";

import { useState } from "react";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { BackedPresales } from "#web/components/presale-pages/BackedPresales.tsx";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { PositionsList } from "../portfolio/HoldingsLists";
import { useSocialAccount } from "../use-social-account";
import { ClaimsLoadError } from "../portfolio/ClaimsLoadError";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { WatchlistCard } from "../watchlist/WatchlistCard";
import { CallsList, CreatedPresalesList } from "./PresaleRows";
import { RecordGroup } from "./RecordGroup";
import { backedTogether, inRightNowOf, ownInRightNow, trackTiles } from "./profile-model";
import { useAmountsHidden, useMePresales, useProfileCalls } from "./use-profile-data";
import styles from "./Profile.module.css";

const VIEWS = [{ value: "backed", label: "Backed" }, { value: "created", label: "Created" }, { value: "record", label: "Record" }, { value: "saved", label: "Saved" }] as const;

function AllBackings({ nowMs }: Readonly<{ nowMs: number }>) {
  const me = useMePresales(true, true);
  const hidden = useAmountsHidden();
  if (me.status === "error") return <ClaimsLoadError title="Backed presales unavailable" message={me.message} retry={me.retry} />;
  if (me.status !== "ready") return <PendingPanel label="Reading backed presales" />;
  return <PositionsList hidden={hidden} nowMs={nowMs} positions={me.value.positions} />;
}

function Backings({ nowMs }: Readonly<{ nowMs: number }>) {
  const { account } = useSocialAccount();
  const [view, setView] = useState("active");
  const multiple = (account?.wallets.length ?? 0) > 1;
  return <>
    {multiple ? <div className={styles.profilePair}>
      <SelectField aria-label="Backed presales by wallet" value={view} onChange={event => setView(event.target.value)}>
        <option value="active">Active wallet</option>
        <option value="all">All wallets · View only</option>
      </SelectField>
    </div> : null}
    {multiple && view === "all" ? <AllBackings nowMs={nowMs} /> : <BackedPresales now={nowMs} />}
  </>;
}

function Created() {
  const me = useMePresales();
  return <CreatedPresalesList presales={me.status === "ready" ? { status: "ready", value: me.value.created } : me} onRetry={me.retry} />;
}

function RecordList({ callsign, nowMs, own }: Readonly<{ callsign: string; nowMs: number; own: boolean }>) {
  const me = useMePresales(true, true);
  const calls = useProfileCalls(callsign, null);
  const hidden = useAmountsHidden();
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
    <CallsList calls={calls} onRetry={calls.retry} hidden={hidden} />
  </>;
}

export default function ProfilePresales({ callsign, nowMs, own }: Readonly<{ callsign: string; nowMs: number; own: boolean }>) {
  const [view, setView] = useState<(typeof VIEWS)[number]["value"]>("backed");
  if (!own) return <RecordList callsign={callsign} nowMs={nowMs} own={own} />;
  return <>
    <div className={styles.profilePair}>
      <Seg aria-label="Your presales" items={VIEWS} size="lg" fit value={view} onValueChange={setView} />
    </div>
    {view === "created" ? <Created /> : null}
    {view === "record" ? <RecordList callsign={callsign} nowMs={nowMs} own={own} /> : null}
    {view === "saved" ? <WatchlistCard nowMs={nowMs} /> : null}
    {view === "backed" ? <Backings nowMs={nowMs} /> : null}
  </>;
}
