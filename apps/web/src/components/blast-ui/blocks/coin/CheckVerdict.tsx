"use client";

import clsx from "clsx";
import { useRef, useState } from "react";

import { BundleIcon, ChevronIcon, DevIcon, PeopleIcon } from "../../Icons.tsx";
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

/** The checks a trader asks first, short enough for the coin header's first row, in one order on every coin. */
const HEADER_CHECKS = [{ label: "Dev", Icon: DevIcon }, { label: "Top 10", Icon: PeopleIcon }, { label: "Bundle", Icon: BundleIcon }] as const;

/** A check's share alone: "Holds 34.8% · sold 56% of buy" is 34.8% here, and "None found" stays in words. */
const shareOnly = (value: string) => /[<\d][\d.,]*%/.exec(value)?.[0] ?? value;

/** Those of the three the coin has an answer for; one it cannot have is left out, as in the Checks card. */
function HeaderChecks({ facts, waiting }: Readonly<{ facts: readonly CoinRiskFact[]; waiting: boolean }>) {
  return HEADER_CHECKS.map(({ label, Icon }) => {
    const fact = facts.find((candidate) => candidate.label === label);
    if (!fact && !waiting) return null;
    return <span key={label} className={styles.headerCheck} data-state={fact?.state ?? "none"}><Icon />{label} <b>{fact ? shareOnly(fact.value) : <SkeletonText>00%</SkeletonText>}</b></span>;
  });
}

/** Room for a chip whose reads are under way: empty and unboxed, so nothing reads as a button. */
function WaitingVerdict({ inHeader }: Readonly<{ inHeader: boolean }>) {
  if (inHeader) return <span className={styles.headerChecks} aria-hidden="true"><HeaderChecks facts={[]} waiting /></span>;
  return <span className={styles.dockVerdict} data-check-verdict="pending" aria-hidden="true"><SkeletonBox className={styles.dockSkeleton} /></span>;
}

/** Each check on its own line, with its figure in its level's colour. Bundle's opens the map. */
function RiskRows({ facts, bundle, checking, openMap }: Readonly<{ facts: readonly CoinRiskFact[]; bundle: CoinRiskFact | null; checking: boolean; openMap: () => void }>) {
  return <dl className={styles.riskRows}>
    {checking && !facts.length && PENDING_CHECKS.map((label) => <div key={label} data-state="none">
      <dt><SkeletonText>{label}</SkeletonText></dt><dd><SkeletonText>00.0%</SkeletonText></dd>
    </div>)}
    {facts.map((fact) => <div key={fact.label} data-state={fact.state ?? "none"}>
      <dt title={fact.note}>{fact.label}</dt>
      <dd>{fact === bundle
        ? <BoardAction surface="plain" className={styles.riskMap} onClick={openMap} aria-label={`${factSaid(fact)}. Open the map`}>
          {fact.value}<ChevronIcon aria-hidden="true" />
        </BoardAction>
        : <>{fact.value}<span className="sr-only">{levelSaid(fact)}</span></>}</dd>
    </div>)}
  </dl>;
}

const IN_HEADER = { mark: "header", side: "bottom", className: styles.headerChecks } as const;
const IN_DOCK = { mark: "", side: "top", className: clsx(styles.verdict, styles.dockVerdict) } as const;

/** The level in a word, and the reason when there is none. */
const levelWords = ({ state }: CheckVerdictView): Readonly<{ word: string; why?: string }> =>
  state === "checking" || state === "unrated" ? NO_LEVEL[state] : { word: RISK_WORD[state] };

const inHeaderChecks = (fact: CoinRiskFact) => HEADER_CHECKS.some(({ label }) => label === fact.label);

/**
 * The risk level beside Buy: "Risk" over Low, Medium or High, in the Checks card's own badge
 * (`.verdict`). A tap lists each check with its figure in that check's colour; Bundle
 * opens the map. While the first reads are under way a skeleton holds its room. While the level is read,
 * "Risk" stands over a skeleton word and a tap lists the checks it has. With no level it says "Unrated" and
 * a tap gives the reason: an empty box beside Buy read as a button that did nothing.
 * `inHeader`: the coin header's first row, which names Dev, Top 10 and Bundle instead of the level and opens the same list.
 */
export function CheckVerdict({ verdict, linked, inHeader = false }: Readonly<{
  verdict: CheckVerdictView | "pending";
  linked?: CheckVerdictLinked;
  inHeader?: boolean;
}>) {
  const [open, setOpen] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  if (verdict === "pending") return <WaitingVerdict inHeader={inHeader} />;
  const { word, why } = levelWords(verdict);
  const bundle = linked ? bundleFact(linked.read) : null;
  // Lead with the checks that set the rating.
  const facts = [...verdict.checks, ...(bundle ? [bundle] : [])].sort(worstFirst);
  const said = [`Risk ${word.toLowerCase()}`, ...(why ? [why.slice(0, -1)] : []), ...facts.map(factSaid)].join(". ") + ".";
  const checking = verdict.state === "checking";
  if (inHeader && !checking && !facts.some(inHeaderChecks)) return null;
  const place = inHeader ? IN_HEADER : IN_DOCK;
  const shown = checking ? <SkeletonText>Medium</SkeletonText> : word;
  // The map outlives the popover it is opened from, so it sits beside it.
  const openMap = () => { setOpen(false); linked?.onOpenChange(true); };
  return <>
    <KitPopover open={open} onOpenChange={setOpen}>
      <KitPopoverTrigger ref={chip} className={place.className} data-state={verdict.state} data-check-verdict={place.mark} aria-label={said}>
        {inHeader ? <HeaderChecks facts={facts} waiting={checking} /> : <><span className={styles.dockLabel}>Risk</span><span>{shown}</span></>}
      </KitPopoverTrigger>
      <KitPopoverNote side={place.side} align="start" label={said}>
        <div className={styles.riskHead} data-state={verdict.state}><span>Risk</span><span>{shown}</span></div>
        {why && !checking && <p className={styles.riskWhy}>{why}</p>}
        <RiskRows facts={facts} bundle={bundle} checking={checking} openMap={openMap} />
      </KitPopoverNote>
    </KitPopover>
    {linked && <LinkedWalletsOverlay read={linked.read} units={linked.units} open={linked.open} onOpenChange={linked.onOpenChange} finalFocus={chip} />}
  </>;
}
