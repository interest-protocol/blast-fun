"use client";

import clsx from "clsx";
import { useBubbleDrag } from "./use-bubble-drag.ts";
import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { atomsValue, countWords, HIDDEN_AMOUNT, localDay, shortQty } from "@blast/core/web/format.ts";
import { holderAddress } from "./holder-address.ts";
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
import { Back, Bodies } from "./MapRing.tsx";
import { frameOf, layoutBubbles } from "./bubble-layout.ts";
import { seriesTone } from "./map-series.ts";
import { BubbleLabel, MapStage } from "./MapStage.tsx";
import { useMapShape } from "./MapWell.tsx";
import { WalletName } from "./LinkedHolders.tsx";
import type { LinkedUnits } from "./linked-holders.ts";
import { distributionView, share, type Receipt, type Recipient } from "./distribution-model.ts";
import styles from "./DistributionMap.module.css";

const ZERO = 0n;
const hidesNone = () => false;

type Measure = "balance" | "received";
type Props = Readonly<{ snapshot: CoinDistributions; namesActive?: boolean; units: LinkedUnits; dev: string | null }>;
type Choice = Readonly<{ selected: string; onChange: (address: string) => void }>;

type PlotBubble = Readonly<{
  id: string;
  /** What reserves its place. `shown` is the part of it drawn, so switching measures never moves a hit target. */
  size: number; shown?: number;
  title: string; share: string; hue: string; empty?: boolean;
}>;

/** Bubbles with no ties to draw, on the same stage and in the same look as the wallet map. The picker beside it is the keyboard path to each. */
function BubblePlot({ bubbles, label, selected, onChange }: Choice & Readonly<{ bubbles: readonly PlotBubble[]; label: string }>) {
  const { box, shape, wide } = useMapShape();
  const defs = `plot-${useId().replace(/[^\w-]/g, "")}`;
  // Only sizes place bubbles: a new measure or name keeps every one where it is.
  const sizes = JSON.stringify(bubbles.map(({ id, size }) => [id, size]));
  const layout = useMemo(() => layoutBubbles((JSON.parse(sizes) as [string, number][]).map(([id, size]) => ({ id, size })), frameOf(shape), null), [sizes, shape]);
  const { width, height } = layout.frame;
  const placed = useMemo(() => [...layout.bubbles.values()], [layout]);
  const { bubbles: discs, grip, pulling, onPointerDownCapture } = useBubbleDrag(placed, width, height);
  const byId = new Map(bubbles.map(bubble => [bubble.id, bubble]));
  return <div ref={box} className={styles.stage}>
    <MapStage frame={layout.frame} shape={shape} wide={wide} label={label} drawn={bubbles} onPointerDownCapture={onPointerDownCapture} defs={<Bodies id={defs} />}>
      <g {...grip} data-pulling={pulling || undefined}>
        {discs.map(({ id, x, y, r }, index) => {
          const { size, shown = size, title, share: words, hue, empty } = byId.get(id)!;
          const drawn = empty ? Math.min(r, 1.2) : r * Math.sqrt(shown / size);
          return <g key={id} transform={`translate(${x} ${y})`} data-wallet="" data-index={index} className={clsx(styles.bubble, seriesTone)} data-series={hue}
            data-active={id === selected || undefined} data-empty={empty || undefined} onClick={() => onChange(id)}>
            <title>{title}</title>
            <circle r={r} className={styles.target} />
            {empty ? null : <Back r={drawn} />}
            <circle r={drawn} className={styles.dot} fill={empty ? undefined : `url(#${defs}-${hue})`} />
            {empty ? null : <BubbleLabel r={drawn} share={words} />}
          </g>;
        })}
      </g>
    </MapStage>
  </div>;
}

function RecipientPlot({ rows, selected, onChange, supply }: Choice & Readonly<{ rows: readonly Recipient[]; supply: bigint }>) {
  const [basis, setBasis] = useState<Measure>("balance");
  const bubbles = useMemo(() => rows.map((row): PlotBubble => ({
    id: row.address, size: Number(row.received > row.balance ? row.received : row.balance), shown: Number(row[basis]),
    title: holderAddress(row.address) + " · " + share(row[basis], supply), share: share(row[basis], supply),
    hue: row.receipts.length > 1 ? "2" : "1", empty: row[basis] === ZERO,
  })), [rows, basis, supply]);
  return <div className={styles.plot}>
    <Seg aria-label="Bubble size" size="sm" value={basis} onValueChange={setBasis}
      items={[{ value: "balance", label: "Held" }, { value: "received", label: "Received" }]} />
    <BubblePlot bubbles={bubbles} selected={selected} onChange={onChange} label="Recipients by share of launch supply" />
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
  return <li>
    <span>{showSender && <span title={sender}>{holderAddress(sender)} · </span>}{localDay(transfer.timestampMs)}
      {href ? <a href={href} target="_blank" rel="noreferrer">View transaction</a> : null}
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
        #{i + 1} · {holderAddress(entry.address)} · {share(entry.balance, whole)} held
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

function Services({ rows, supply, dev }: Readonly<{
  rows: ReturnType<typeof distributionView>["services"]; supply: bigint; dev: string | null;
}>) {
  if (!rows.length) return null;
  const total = rows.reduce((held, wallet) => held + wallet.balance, ZERO);
  return <details className={styles.coverage}>
    <summary>{countWords(rows.length, "listed service", "listed services")} excluded · {share(total, supply)} held</summary>
    {rows.map(row => <div key={row.address} className={styles.service}>
      <WalletName address={row.address} names={new Map([[row.address, row.service.name]])} dev={dev} copy />
      <p>{holderAddress(row.address)} · {share(row.received, supply)} received · {share(row.balance, supply)} held</p>
      <ul className={styles.proofs}>
        {row.receipts.map(entry => <TransferRow key={`${entry.transfer.checkpoint}.${entry.transfer.txSlot}`}
          entry={entry} supply={supply} showSender />)}
      </ul>
    </div>)}
  </details>;
}

/** The first pick sticks to the address even if the order changes while the map is open. */
function DistributionDetails({ view, snapshot, units, dev, namesActive }: Props & Readonly<{ view: ReturnType<typeof distributionView> }>) {
  const [selected, pick] = useState(() => view.recipients[0]!.address);
  const found = view.recipients.some(row => row.address === selected);
  const whole = snapshot.originalSupply;
  return (
    <div className={styles.split}>
      <RecipientPlot rows={view.recipients} selected={selected} onChange={pick} supply={whole} />
      {found ? <Inspect namesActive={namesActive} snapshot={snapshot} rows={view.recipients} selected={selected} onChange={pick} units={units} dev={dev} />
        : <div role="status">{holderAddress(selected)} is missing from the new sample. <KitButton onClick={() => pick(view.recipients[0]!.address)}>Show first recipient</KitButton></div>}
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
  if (!view.recipients.length) return <EmptyState title={snapshot.coverage.status === "partial"
    ? "No distributions in the partial history" : "No distributions in the sampled history"} />;
  const sourceRow = view.sources.length === 1 ? view.sources[0] : null;
  const whole = snapshot.originalSupply;
  return <div className={styles.view}>
    <div className={styles.heading}>
      <p><b>{share(view.held, whole)}</b> held by {countWords(view.holders, "recipient", "recipients")}</p>
      <p className={styles.muted}>{share(view.received, whole)} of launch supply sent to {view.recipients.length} wallets · {countWords(view.repeat, "repeat recipient", "repeat recipients")}</p>
      <p className={styles.muted}>{snapshot.coverage.status === "partial" ? "Partial history" : "Sampled history"} · {localDay(snapshot.timestampMs)}</p>
      {view.zero > ZERO && <p className={styles.muted}>Excluded {share(view.zero, whole)} sent to reserved addresses</p>}
    </div>
    {snapshot.sources.length > 1 && <SelectField aria-label="Distribution source" value={active} onChange={e => setSource(e.target.value)}>
      <option value="">All {snapshot.sources.length} sources · unique wallets</option>
      {snapshot.sources.map(s => <option key={s.address} value={s.address}>{holderAddress(s.address)} · {countWords(s.transfers.length, "transfer", "transfers")}</option>)}
    </SelectField>}
    {sourceRow && <div className={styles.source}>
      <span>From</span><NamedWallet enabled={namesActive} address={sourceRow.address} dev={dev} /><span>Holds {share(sourceRow.balance, whole)}</span>
    </div>}
    <Services rows={view.services} supply={whole} dev={dev} />
    <DistributionDetails key={active} view={view} snapshot={snapshot} units={units} dev={dev} namesActive={namesActive} />
  </div>;
}

/** A holder can be a grouped account. Balance size is the only evidence on this view. */
export function CurrentHolderMap({ holders, units, hides = hidesNone }: Readonly<{ holders: readonly HomeHolderPosition[]; units: LinkedUnits; /** Whether the viewer hides what a wallet or callsign holds. */ hides?: (who: string) => boolean }>) {
  const rows = useMemo(() => holderRows(holders).map((row, i) => ({
    ...row, balance: BigInt(holders[i]!.balance),
  })).filter(row => row.balance > ZERO && !row.service), [holders]);
  const told = (row: (typeof rows)[number], amount: string | null) => hides(row.key) ? HIDDEN_AMOUNT : amount;
  const bubbles = rows.map((row): PlotBubble => {
    const held = told(row, row.share ?? quantity(row.balance, units));
    return { id: row.key, size: Number(row.balance), title: row.name + " · " + (held ?? "Share unavailable"), share: held ?? "—", hue: "none" };
  });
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
          <BubblePlot bubbles={bubbles} selected={chosen?.key ?? ""} onChange={pick} label="Top holders by current balance" />
        </div>
        <div className={styles.inspect}>
          <SelectField aria-label="Current holder" value={chosen?.key ?? ""} onChange={event => pick(event.target.value)}>
            {!chosen && <option value="" disabled>Choose a holder</option>}
            {rows.map(row => <option key={row.key} value={row.key}>#{row.rank} · {row.name} · {told(row, row.share) ?? "—"}</option>)}
          </SelectField>
          {chosen ? <>
            <dl className={styles.values}>
              <div><dt>Held</dt><dd>{told(chosen, quantity(chosen.balance, units)) ?? "—"}</dd></div>
              <div><dt>Supply share</dt><dd>{told(chosen, chosen.share) ?? "—"}</dd></div>
            </dl>
            {chosen.path ? <KitButtonLink href={chosen.path} variant="line">Open profile</KitButtonLink>
              : chosen.address && <KitButtonLink href={walletPagePath(chosen.address)} variant="line">Open wallet</KitButtonLink>}
          </> : <p>The selected holder is no longer in this group.</p>}
        </div>
      </div>
    </div>
  </div>;
}
