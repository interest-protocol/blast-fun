"use client";

import clsx from "clsx";
import { useRef, useState } from "react";

import { ChevronIcon } from "../../Icons.tsx";
import { BoardAction } from "../../kit/BoardAction.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { SkeletonBox, SkeletonText } from "../../Skeleton.tsx";
import { RISK_WORD, worstFirst, type CoinRiskFact, type RiskState } from "./coin-risk-card.ts";
import { LinkedWalletsOverlay } from "./LinkedWallets.tsx";
import { bundleFact, type LinkedUnits, type LinksRead } from "./linked-holders.ts";
import styles from "./bonding-coin.module.css";

/** The level, or why there is none yet, and the judged checks behind it, every figure already written for display. */
export type CheckVerdictView = Readonly<{ state: RiskState | "checking" | "unrated"; checks: readonly CoinRiskFact[] }>;

/** The chip without a level, as Home's preview has it, and the reason. While the level is read its word is a skeleton, and `word` and `why` are only spoken. */
const NO_LEVEL = {
  checking: { word: "Checking", why: "Still reading who holds this coin." },
  unrated: { word: "Unrated", why: "Not enough data to rate this coin yet." },
} as const;

/** The checks nearly every coin answers, as the size of the rows on their way. */
const PENDING_CHECKS = ["Largest holder", "Dev Holds", "Top 10"] as const;

/** The linked-wallets read: the Bundle row's answer and the map it opens. */
export type CheckVerdictLinked = Readonly<{ read: LinksRead; units: LinkedUnits; open: boolean; onOpenChange: (open: boolean) => void }>;

/** A check's own level in words, for a screen reader: the eye has the figure's colour. */
const levelSaid = ({ state }: CoinRiskFact) => (state ? `, ${RISK_WORD[state].toLowerCase()}` : "");
/** One check as it is spoken: "Bundle Yes, 5.7%, medium". */
const factSaid = (fact: CoinRiskFact) => `${fact.label} ${fact.value.replace(" · ", ", ")}${levelSaid(fact)}`;

/**
 * The risk level beside Buy: "Risk" over Low, Medium or High, in the Checks card's own badge
 * (`.verdict`). A tap lists each check with its figure in that check's colour; Bundle
 * opens the map. While the first reads are under way a skeleton holds its room. While the level is read,
 * "Risk" stands over a skeleton word and a tap lists the checks it has. With no level it says "Unrated" and
 * a tap gives the reason: an empty box beside Buy read as a button that did nothing.
 */
export function CheckVerdict({ verdict, linked }: Readonly<{
  verdict: CheckVerdictView | "pending";
  linked?: CheckVerdictLinked;
}>) {
  const [open, setOpen] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  // The read is under way: hold the chip's room, empty and unboxed, so nothing reads as a button.
  if (verdict === "pending") return (
    <span className={styles.dockVerdict} data-check-verdict="pending" aria-hidden="true">
      <SkeletonBox className={styles.dockSkeleton} />
    </span>
  );
  const { word, why } = verdict.state === "checking" || verdict.state === "unrated" ? NO_LEVEL[verdict.state] : { word: RISK_WORD[verdict.state], why: undefined };
  const bundle = linked ? bundleFact(linked.read) : null;
  // Lead with the checks that set the rating.
  const facts = [...verdict.checks, ...(bundle ? [bundle] : [])].sort(worstFirst);
  const said = [`Risk ${word.toLowerCase()}`, ...(why ? [why.slice(0, -1)] : []), ...facts.map(factSaid)].join(". ") + ".";
  const checking = verdict.state === "checking";
  const shown = checking ? <SkeletonText>Medium</SkeletonText> : word;
  // The map outlives the popover it is opened from, so it sits beside it.
  const openMap = () => { setOpen(false); linked?.onOpenChange(true); };
  return <>
    <KitPopover open={open} onOpenChange={setOpen}>
      <KitPopoverTrigger ref={chip} className={clsx(styles.verdict, styles.dockVerdict)} data-state={verdict.state} data-check-verdict="" aria-label={said}>
        <span className={styles.dockLabel}>Risk</span><span>{shown}</span>
      </KitPopoverTrigger>
      <KitPopoverNote side="top" align="start" label={said}>
        <div className={styles.riskHead} data-state={verdict.state}><span>Risk</span><span>{shown}</span></div>
        {why && !checking && <p className={styles.riskWhy}>{why}</p>}
        <dl className={styles.riskRows}>
          {checking && !facts.length && PENDING_CHECKS.map((label) => <div key={label} data-state="none">
            <dt><SkeletonText>{label}</SkeletonText></dt><dd><SkeletonText>00.0%</SkeletonText></dd>
          </div>)}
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
