"use client";

import clsx from "clsx";
import { hierarchy, pack } from "d3-hierarchy";
import { select } from "d3-selection";
import { zoomIdentity, type ZoomBehavior } from "d3-zoom";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { atomsValue, countWords, localDay, shortAddress, shortQty } from "@blast/core/web/format.ts";
import type { CoinDistributions } from "@blast/core/modules/launchpad-contract/distributions.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { confirmedNameQuery } from "#web/components/blast-ui/blocks/leaderboard/name-query.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import { holderRows } from "./holders-tape.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { MinusIcon, PlusIcon, ReplayIcon } from "#web/components/blast-ui/Icons.tsx";
import map from "./LinkedHolders.module.css";
import { mapZoom, PANS, SIZE } from "./wallet-map-zoom.ts";
import { WalletLighting, WalletName } from "./LinkedHolders.tsx";
import type { LinkedUnits } from "./linked-holders.ts";
import { distributionView, share, type Receipt, type Recipient } from "./distribution-model.ts";
import styles from "./DistributionMap.module.css";

const ZERO = 0n;

type Measure = "balance" | "received";
type Props = Readonly<{ snapshot: CoinDistributions; namesActive?: boolean; units: LinkedUnits; dev: string | null }>;
type Choice = Readonly<{ selected: string; onChange: (address: string) => void }>;

/** Reserve the larger size for both views so switching measures never moves a hit target. */
function place<T extends { balance: bigint; received?: bigint }>(rows: readonly T[]) {
  type Node = { row?: T; children?: Node[]; size: number };
  const root = hierarchy<Node>({ size: 0, children: rows.map(row => ({
    row, size: Number(row.received !== undefined && row.received > row.balance ? row.received : row.balance),
  })) }).sum(n => n.size).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  return pack<Node>().size([360, 360]).padding(3)(root).leaves();
}

function ZoomPlot({ children, markers, label }: Readonly<{ children: ReactNode; markers: string; label: string }>) {
  const svg = useRef<SVGSVGElement>(null);
  const scene = useRef<SVGGElement>(null);
  const zoom = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const behavior = mapZoom({
      zoomed: () => element.hasAttribute("data-zoomed"),
      onGesture: () => {},
      onZoom: next => {
        scene.current?.setAttribute("transform", next.toString());
        element.toggleAttribute("data-zoomed", next.k > PANS);
        element.toggleAttribute("data-off-fit", Math.abs(next.k - 1) > 0.02);
      },
    }).extent([[0, 0], [SIZE, SIZE]]);
    zoom.current = behavior;
    const selection = select(element).call(behavior);
    return () => { selection.on(".zoom", null); };
  }, []);
  function adjust(factor?: number) {
    if (!svg.current || !zoom.current) return;
    const selection = select(svg.current);
    if (factor) zoom.current.scaleBy(selection, factor);
    else zoom.current.transform(selection, zoomIdentity);
  }
  return <div className={map.well}>
    <svg ref={svg} className={map.map} viewBox={`0 0 ${SIZE} ${SIZE}`} role="img"
      aria-label={label} onDoubleClick={() => adjust()}>
      <defs><WalletLighting markers={markers} /></defs>
      <g ref={scene}><g transform={`translate(1 1) scale(${(SIZE - 2) / 360})`}>{children}</g></g>
    </svg>
    <div className={clsx(map.zoom, styles.zoomBar)}>
      <IconButton className={map.fit} aria-label="Fit the map" onClick={() => adjust()}><ReplayIcon /></IconButton>
      <IconButton aria-label="Zoom in" onClick={() => adjust(1.6)}><PlusIcon /></IconButton>
      <IconButton aria-label="Zoom out" onClick={() => adjust(1 / 1.6)}><MinusIcon /></IconButton>
    </div>
  </div>;
}

function BubblePlot({ rows, selected, onChange, supply }: Choice & Readonly<{ rows: readonly Recipient[]; supply: bigint }>) {
  const [basis, setBasis] = useState<Measure>("balance");
  const markers = `distribution-${useId().replace(/[^\w-]/g, "")}`;
  const nodes = useMemo(() => place(rows), [rows]);
  return <div className={styles.plot}>
    <Seg aria-label="Bubble size" size="sm" value={basis} onValueChange={setBasis}
      items={[{ value: "balance", label: "Held" }, { value: "received", label: "Received" }]} />
    {/* The adjacent recipient selector gives every tiny bubble a keyboard and touch equivalent. */}
    <ZoomPlot markers={markers} label="Recipients by share of launch supply">
      {nodes.map(({ x, y, r, data }) => {
        const row = data.row!;
        const amount = row[basis];
        const radius = r * Math.sqrt(Number(amount) / data.size);
        const size = Math.max(radius, Math.min(r, 4));
        return <g key={row.address} transform={`translate(${x} ${y})`}
          className={styles.bubble} data-active={row.address === selected || undefined}
          data-empty={amount === ZERO || undefined} data-repeat={row.receipts.length > 1 || undefined}
          onClick={() => onChange(row.address)}>
          <title>{shortAddress(row.address) + " · " + share(amount, supply)}</title>
          <circle fill="transparent" r={r + 1} />
          <circle className={styles.dot} r={size} />
          {amount > ZERO && <circle r={size} fill={`url(#${markers}-shade)`} />}
          {row.address === selected && <circle className={styles.ring} r={size + 1} />}
        </g>;
      })}
    </ZoomPlot>
    <p className={styles.key}><span>One transfer</span><span>Repeat</span>{basis === "balance" && rows.some(r => !r.balance) && <span>Empty</span>}</p>
  </div>;
}

/** Resolve only the wallet being inspected and the active source, never the entire map. */
function NamedWallet({ address, dev, enabled = true }: Readonly<{ address: string; dev: string | null; enabled?: boolean }>) {
  const result = useQuery({ ...confirmedNameQuery(address), enabled }, useAppQueryClient());
  const names = new Map<string, string>();
  if (result.isSuccess && result.data) names.set(address, result.data);
  return <WalletName address={address} dev={dev} names={names} copy />;
}

function TransferRow({ entry, supply, showSender }: Readonly<{ entry: Receipt; supply: bigint; showSender: boolean }>) {
  const { transfer, amount, sender } = entry;
  const href = useExplorerUrl("tx", transfer.digest);
  const proof = `Checkpoint ${transfer.checkpoint}, slot ${transfer.txSlot}`;
  return <li>
    <span>{showSender && <span title={sender}>{shortAddress(sender)} · </span>}{localDay(transfer.timestampMs)}
      {href ? <a href={href} target="_blank" rel="noreferrer" title={proof}>View transaction</a> : <small>{proof}</small>}
    </span>
    <b>{share(amount, supply)}</b>
  </li>;
}

function quantity(value: bigint, units: LinkedUnits) {
  const amount = atomsValue(value, units.decimals);
  return amount === null ? null : `${shortQty(amount)} ${units.symbol}`;
}

function Inspect({ snapshot, units, dev, namesActive, rows, selected, onChange }: Props & Choice & Readonly<{ rows: readonly Recipient[] }>) {
  const row = rows.find(r => r.address === selected)!;
  const whole = snapshot.originalSupply;
  return <div className={styles.inspect}>
    <SelectField aria-label="Recipient" value={row.address} onChange={event => onChange(event.target.value)}>
      {rows.map((entry, i) => <option key={entry.address} value={entry.address}>
        #{i + 1} · {shortAddress(entry.address)} · {share(entry.balance, whole)} held
      </option>)}
    </SelectField>
    <NamedWallet enabled={namesActive} address={row.address} dev={dev} />
    <dl className={styles.values}>
      <div><dt>Held</dt><dd><small>{quantity(row.balance, units)}</small>{share(row.balance, whole)}</dd></div>
      <div><dt>Received</dt><dd><small>{quantity(row.received, units)}</small>{share(row.received, whole)}</dd></div>
    </dl>
    <h4>{countWords(row.receipts.length, "transfer", "transfers")}</h4>
    <ul className={styles.proofs}>
      {row.receipts.map(entry => <TransferRow key={`${entry.transfer.checkpoint}.${entry.transfer.txSlot}`}
        entry={entry} supply={whole} showSender={snapshot.sources.length > 1} />)}
    </ul>
  </div>;
}

function sampleLimit(reason: string | null) {
  switch (reason) {
    case "candidate_limit": return "Some possible transfers fell outside the scan limit.";
    case "transaction_limit": return "Some transactions had too many balance changes to check in full.";
    case "result_limit": return "More distributions were found than can be displayed.";
    default: return null;
  }
}

function Services({ rows, supply, dev }: Readonly<{
  rows: ReturnType<typeof distributionView>["services"]; supply: bigint; dev: string | null;
}>) {
  if (!rows.length) return null;
  const total = rows.reduce((held, wallet) => held + wallet.balance, ZERO);
  return <details className={styles.coverage}>
    <summary>{countWords(rows.length, "listed service", "listed services")} excluded · {share(total, supply)} held</summary>
    {rows.map(row => <div key={row.address} className={styles.service}>
      <WalletName address={row.address} names={new Map([[row.address, row.service.name]])} dev={dev} copy />
      <p>{shortAddress(row.address)} · {share(row.received, supply)} received · {share(row.balance, supply)} held</p>
      <ul className={styles.proofs}>
        {row.receipts.map(entry => <TransferRow key={`${entry.transfer.checkpoint}.${entry.transfer.txSlot}`}
          entry={entry} supply={supply} showSender />)}
      </ul>
    </div>)}
  </details>;
}

function Coverage({ snapshot, zero }: Readonly<{ snapshot: CoinDistributions; zero: bigint }>) {
  const scope = snapshot.coverage;
  return <details className={styles.coverage}>
    <summary>{scope.status === "partial" ? "Partial history" : "Sampled history"} · {countWords(scope.holdersChecked, "holder", "holders")} checked</summary>
    {sampleLimit(scope.reason) && <p>{sampleLimit(scope.reason)}</p>}
    <p>Up to {scope.changesPerHolder} changes per holder. Only verified sends to five or more eligible recipients are shown. Other distributions can be missing.</p>
    {scope.firstCheckpoint !== null && scope.lastCheckpoint !== null && <p>Sampled checkpoints {scope.firstCheckpoint}–{scope.lastCheckpoint}.</p>}
    <p>Balances at checkpoint {snapshot.checkpoint} · {localDay(snapshot.timestampMs)}. Each address counts once. All percentages use launch supply. Holdings may include other buys and transfers. An empty balance does not prove a sale.</p>
    {zero > ZERO && <p>Excluded {share(zero, snapshot.originalSupply)} sent to reserved addresses.</p>}
  </details>;
}

/** The first pick sticks to the address even if the order changes while the map is open. */
function DistributionDetails({ view, snapshot, units, dev, namesActive }: Props & Readonly<{ view: ReturnType<typeof distributionView> }>) {
  const [selected, pick] = useState(() => view.recipients[0]!.address);
  const found = view.recipients.some(row => row.address === selected);
  const whole = snapshot.originalSupply;
  return (
    <div className={styles.split}>
      <BubblePlot rows={view.recipients} selected={selected} onChange={pick} supply={whole} />
      {found ? <Inspect namesActive={namesActive} snapshot={snapshot} rows={view.recipients} selected={selected} onChange={pick} units={units} dev={dev} />
        : <div role="status">{shortAddress(selected)} is missing from the new sample. <KitButton onClick={() => pick(view.recipients[0]!.address)}>Show first recipient</KitButton></div>}
    </div>
  );
}

export function DistributionMap({ snapshot, units, dev, namesActive = true }: Props) {
  const [active, setSource] = useState("");
  const view = useMemo(() => distributionView(snapshot, active), [snapshot, active]);
  if (snapshot.coverage.status === "unavailable") return <p>Distribution history is unavailable for this coin.</p>;
  if (active && !view.sources.length) return <div role="status">
    This source is missing from the new sample. <KitButton onClick={() => setSource("")}>Show all sources</KitButton>
  </div>;
  if (!view.recipients.length) return <>
    <p>No distributions found in the sampled history.</p>
    <Coverage snapshot={snapshot} zero={ZERO} />
  </>;
  const sourceRow = view.sources.length === 1 ? view.sources[0] : null;
  const whole = snapshot.originalSupply;
  return <div className={styles.view}>
    <div className={styles.heading}>
      <p><b>{share(view.held, whole)}</b> held by {countWords(view.holders, "recipient", "recipients")}</p>
      <p className={styles.muted}>{share(view.received, whole)} of launch supply sent to {view.recipients.length} wallets · {countWords(view.repeat, "repeat recipient", "repeat recipients")}</p>
      <p className={styles.muted}>{snapshot.coverage.status === "partial" ? "Partial history" : "Sampled history"} · {localDay(snapshot.timestampMs)} · Checkpoint {snapshot.checkpoint}</p>
      <p className={styles.muted}>A common sender alone cannot establish shared ownership.</p>
    </div>
    {snapshot.sources.length > 1 && <SelectField aria-label="Distribution source" value={active} onChange={e => setSource(e.target.value)}>
      <option value="">All {snapshot.sources.length} sources · unique wallets</option>
      {snapshot.sources.map(s => <option key={s.address} value={s.address}>{shortAddress(s.address)} · {countWords(s.transfers.length, "transfer", "transfers")}</option>)}
    </SelectField>}
    {sourceRow && <div className={styles.source}>
      <span>From</span><NamedWallet enabled={namesActive} address={sourceRow.address} dev={dev} /><span>Holds {share(sourceRow.balance, whole)}</span>
    </div>}
    <Services rows={view.services} supply={whole} dev={dev} />
    <DistributionDetails key={active} view={view} snapshot={snapshot} units={units} dev={dev} namesActive={namesActive} />
    <Coverage snapshot={snapshot} zero={view.zero} />
  </div>;
}

/** A holder can be a grouped account. Balance size is the only evidence on this view. */
export function CurrentHolderMap({ holders, units }: Readonly<{ holders: readonly HomeHolderPosition[]; units: LinkedUnits }>) {
  const markers = `balances-${useId().replace(/[^\w-]/g, "")}`;
  const rows = useMemo(() => holderRows(holders, null).map((row, i) => ({
    ...row, balance: BigInt(holders[i]!.balance),
  })).filter(row => row.balance > ZERO && !row.service), [holders]);
  const nodes = useMemo(() => place(rows), [rows]);
  const [picked, pick] = useState(() => rows[0]?.key);
  if (!rows.length) return <EmptyState title="No current holders to map" />;
  const chosen = rows.find(row => row.key === picked);
  return <div className={styles.frame}>
    <div className={styles.view}>
      <div className={styles.heading}>
        <b>Top holders</b>
        <p>Bubble size shows current holdings. Link and transfer history is unavailable.</p>
        <p className={styles.muted}>{countWords(rows.length, "holder", "holders")} shown from the top {holders.length}. Labeled services are excluded. Accounts can include several wallets.</p>
      </div>
      <div className={styles.split}>
        <div className={styles.plot}>
          <ZoomPlot markers={markers} label="Top holders by current balance">
            {nodes.map(({ x, y, r, data }) => {
              const row = data.row!;
              return <g key={row.key} transform={`translate(${x} ${y})`}
                className={styles.bubble} data-active={row.key === chosen?.key || undefined} onClick={() => pick(row.key)}>
                <title>{row.name + " · " + (row.share ?? quantity(row.balance, units) ?? "Share unavailable")}</title>
                <circle fill="transparent" r={r + 1} />
                <circle className={styles.dot} r={r} />
                <circle r={r} fill={`url(#${markers}-shade)`} />
                {row.key === chosen?.key && <circle className={styles.ring} r={r + 1} />}
              </g>;
            })}
          </ZoomPlot>
        </div>
        <div className={styles.inspect}>
          <SelectField aria-label="Current holder" value={chosen?.key ?? ""} onChange={event => pick(event.target.value)}>
            {!chosen && <option value="" disabled>Choose a holder</option>}
            {rows.map(row => <option key={row.key} value={row.key}>#{row.rank} · {row.name} · {row.share ?? "—"}</option>)}
          </SelectField>
          {chosen ? <>
            <dl className={styles.values}>
              <div><dt>Held</dt><dd>{quantity(chosen.balance, units) ?? "—"}</dd></div>
              <div><dt>Supply share</dt><dd>{chosen.share ?? "—"}</dd></div>
            </dl>
            {chosen.path ? <KitButtonLink href={chosen.path} variant="line">Open profile</KitButtonLink>
              : chosen.address && <KitButtonLink href={walletPagePath(chosen.address)} variant="line">Open wallet</KitButtonLink>}
          </> : <p>The selected holder is no longer in this group.</p>}
        </div>
      </div>
    </div>
  </div>;
}
