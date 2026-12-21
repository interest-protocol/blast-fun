"use client";

import clsx from "clsx";
import { useRef, useState } from "react";

import { ChevronIcon } from "../../Icons.tsx";
import { BoardAction } from "../../kit/BoardAction.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { SkeletonBox } from "../../Skeleton.tsx";
import { RISK_WORD, type CoinRiskFact, type RiskState } from "./coin-risk-card.ts";
import { LinkedWalletsOverlay } from "./LinkedWallets.tsx";
import { bundleFact, type LinkedUnits, type LinksRead } from "./linked-holders.ts";
import styles from "./bonding-coin.module.css";

/** The level and the judged checks behind it, every figure already written for display. */
export type CheckVerdictView = Readonly<{ state: RiskState; checks: readonly CoinRiskFact[] }>;

/** The linked-wallets read: the Bundle row's answer and the map it opens. */
export type CheckVerdictLinked = Readonly<{ read: LinksRead; units: LinkedUnits; open: boolean; onOpenChange: (open: boolean) => void }>;

/** A check's own level in words, for a screen reader: the eye has the figure's colour. */
const levelSaid = ({ state }: CoinRiskFact) => (state ? `, ${RISK_WORD[state].toLowerCase()}` : "");
/** One check as it is spoken: "Bundle Yes, 5.7%, medium". */
const factSaid = (fact: CoinRiskFact) => `${fact.label} ${fact.value.replace(" · ", ", ")}${levelSaid(fact)}`;

/**
 * The risk level beside Buy: "Risk" over Low, Medium or High, in the Checks card's own badge
 * (`.verdict`). A tap lists each check with its figure in that check's colour; Bundle
 * opens the map. While the reads are under way its room stays empty and unboxed; with nothing to say
 * there is no chip at all. An empty box beside Buy read as a button that did nothing.
 */
export function CheckVerdict({ verdict, linked }: Readonly<{
  verdict: CheckVerdictView | "pending" | null;
  linked?: CheckVerdictLinked;
}>) {
  const [open, setOpen] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  // An empty result must leave Buy and Sell under the same fingers as the pending read.
  if (!verdict) return <span aria-hidden="true" className={styles.dockVerdict} />;
  // The read is under way: hold the chip's room, empty and unboxed, so nothing reads as a button.
  if (verdict === "pending") return (
    <span className={styles.dockVerdict} data-check-verdict="pending" aria-hidden="true">
      <SkeletonBox className={styles.dockSkeleton} />
    </span>
  );
  const word = RISK_WORD[verdict.state];
  const bundle = linked ? bundleFact(linked.read) : null;
  // Lead with the checks that set the rating. Keep the other figures in their original order.
  const facts = [...verdict.checks, ...(bundle ? [bundle] : [])];
  if (verdict.state !== "ok") facts.sort((a, b) => Number(b.state === verdict.state) - Number(a.state === verdict.state));
  const said = [`Risk ${word.toLowerCase()}`, ...facts.map(factSaid)].join(". ") + ".";
  // The map outlives the popover it is opened from, so it sits beside it.
  const openMap = () => { setOpen(false); linked?.onOpenChange(true); };
  return <>
    <KitPopover open={open} onOpenChange={setOpen}>
      <KitPopoverTrigger ref={chip} className={clsx(styles.verdict, styles.dockVerdict)} data-state={verdict.state} data-check-verdict="" aria-label={said}>
        <span className={styles.dockLabel}>Risk</span><span>{word}</span>
      </KitPopoverTrigger>
      <KitPopoverNote side="top" align="start" label={said}>
        <div className={styles.riskHead} data-state={verdict.state}><span>Risk</span><span>{word}</span></div>
        <dl className={styles.riskRows}>
          {facts.map((fact) => <div key={fact.label} data-state={fact.state ?? "none"} data-decrease={fact.decrease || undefined}>
            <dt title={fact.note}>{fact.label}</dt>
            <dd>{fact === bundle
              ? <BoardAction surface="plain" className={styles.riskMap} onClick={openMap} aria-label={`${factSaid(fact)}. Open the map`}>
                {fact.value}<ChevronIcon aria-hidden="true" />
              </BoardAction>
              : <>{fact.value}<span className="sr-only">{levelSaid(fact)}</span></>}</dd>
          </div>)}
        </dl>
      </KitPopoverNote>
    </KitPopover>
    {linked && <LinkedWalletsOverlay read={linked.read} units={linked.units} open={linked.open} onOpenChange={linked.onOpenChange} finalFocus={chip} />}
  </>;
}
