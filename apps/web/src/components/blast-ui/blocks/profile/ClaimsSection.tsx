"use client";

import clsx from "clsx";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DisclosureSummary } from "../../kit/DisclosureButton.tsx";
import { Chip } from "../../kit/Chip.tsx";
import { Tag } from "../../kit/Tag.tsx";
import { SkeletonLine, SkeletonText } from "../../Skeleton.tsx";
import styles from "./Claims.module.css";

/**
 * How many things can be claimed now: `undefined` while the reads are pending, `"unknown"` when
 * nothing was found but a read failed or left rows out, so a 0 would be a guess.
 */
export type ClaimCount = number | "unknown" | undefined;

/** A claim that was found counts even when a read is missing; a 0 needs every read to have answered. */
export function claimCount(found: number, complete: boolean): number | "unknown" {
  return found > 0 || complete ? found : "unknown";
}

/**
 * What each Claims section has ready to claim, so the page can say it once at the top.
 * A section reports its `ClaimCount` and leaves the tally when it unmounts. Keys with a `:` are parts of one section (a linked wallet's launch fees) and only
 * add up into that section's badge, never into the page total on their own.
 */
type Tally = Readonly<{ counts: ReadonlyMap<string, ClaimCount>; report: (key: string, ready: ClaimCount | null) => void }>;

const TallyContext = createContext<Tally | null>(null);
const NO_TALLY: Tally = { counts: new Map(), report: () => undefined };

function useTally(): Tally {
  return useContext(TallyContext) ?? NO_TALLY;
}

/** Whether a Claims tally is above: a section that sums its own parts mounts one when it is alone. */
export function useHasClaimsTally(): boolean {
  return useContext(TallyContext) !== null;
}

export function ClaimsTallyProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [counts, setCounts] = useState<ReadonlyMap<string, ClaimCount>>(new Map());
  const report = useCallback((key: string, ready: ClaimCount | null) => {
    setCounts((current) => {
      if (ready === null) {
        if (!current.has(key)) return current;
        const next = new Map(current);
        next.delete(key);
        return next;
      }
      if (current.has(key) && current.get(key) === ready) return current;
      return new Map(current).set(key, ready);
    });
  }, []);
  const value = useMemo(() => ({ counts, report }), [counts, report]);
  return <TallyContext value={value}>{children}</TallyContext>;
}

/** Report `ready` under `key` while mounted. */
export function useClaimsReport(key: string, ready: ClaimCount) {
  const { report } = useTally();
  useEffect(() => {
    report(key, ready);
  }, [key, ready, report]);
  useEffect(() => () => report(key, null), [key, report]);
}

/** The number in a count that has one. */
function known(ready: ClaimCount): number {
  return typeof ready === "number" ? ready : 0;
}

/** The sum of every part reported under `prefix`: undefined while any part is pending, or when none reported. */
export function useClaimsPartsTotal(prefix: string): ClaimCount {
  const { counts } = useTally();
  const parts = [...counts].filter(([key]) => key.startsWith(prefix)).map(([, ready]) => ready);
  if (parts.length === 0 || parts.includes(undefined)) return undefined;
  return claimCount(parts.reduce<number>((sum, ready) => sum + known(ready), 0), !parts.includes("unknown"));
}

/** The page's sections in their order on the page, with the words the top line uses. */
const SECTIONS = [
  { key: "fees", label: "Launch fees" },
  { key: "presale", label: "Presale" },
  { key: "earnings", label: "Creator earnings" },
  { key: "caps", label: "Creator caps" },
] as const;

function sectionId(key: string) {
  return `claims-${key}`;
}

/** Open a section and bring it into view: what a top-line chip does. */
function openSection(key: string) {
  const section = document.getElementById(sectionId(key));
  if (!(section instanceof HTMLDetailsElement)) return;
  section.open = true;
  section.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  section.querySelector("summary")?.focus({ preventScroll: true });
}

/**
 * The first thing on Claims: how many claims are ready, and where. Each chip opens its section.
 * It says there is nothing only once every section has answered: the first render precedes their
 * reports, and a failed read is not a zero.
 */
export function ClaimsSummary() {
  const { counts } = useTally();
  const sections = SECTIONS.filter(({ key }) => counts.has(key));
  const pending = !sections.length || sections.some(({ key }) => counts.get(key) === undefined);
  const unknown = sections.some(({ key }) => counts.get(key) === "unknown");
  const ready = sections.map((section) => ({ ...section, ready: known(counts.get(section.key)) })).filter((section) => section.ready > 0);
  const total = ready.reduce((sum, section) => sum + section.ready, 0);
  return (
    <div aria-live="polite" className={styles.summary} data-ready={total > 0 ? "" : undefined}>
      <p className={styles.summaryLine}>
        {total > 0 ? <><b className="num">{total}</b> <span>ready<span className={styles.summarySuffix}> to claim</span></span></> : <EmptyTally pending={pending} unknown={unknown} />}
      </p>
      {/* One section ready: the line already says how many, and its own header says where. */}
      {ready.length > 1 ? (
        <div className={styles.summaryChips}>
          {ready.map((section) => (
            <Chip key={section.key} onClick={() => openSection(section.key)}>
              {section.label} <span className="num">{section.ready}</span>
            </Chip>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The top line while no claim has been found. */
function EmptyTally({ pending, unknown }: Readonly<{ pending: boolean; unknown: boolean }>) {
  if (pending) return <SkeletonLine label="Checking your claims" status={false} />;
  return unknown ? "Some claims haven’t been checked" : "Nothing to claim right now";
}

/**
 * One Claims section: a collapsed row that says what is inside before it opens. `ready` is how
 * many things can be claimed now and shows as a pink count, a muted 0, or "Not checked" when a
 * read failed. `count` is for a section that only lists (schedules, history): a muted number. `id` names the section for the top line, which counts every section with `ready`.
 */
export function ClaimsSection({ id, title, ready, count, children }: Readonly<{ id: string; title: string; ready?: ClaimCount; count?: number; children: ReactNode }>) {
  const claimable = ready !== undefined || id in CLAIMABLE;
  return (
    <details className={clsx("card", styles.fold)} id={sectionId(id)}>
      <DisclosureSummary className={styles.foldHead}>
        <span className={styles.foldTitle}>{title}</span>
        <span className={styles.foldBadge}>
          {claimable ? <ReadyBadge ready={ready} /> : count === undefined ? null : <span className={styles.foldCount}>{count}</span>}
        </span>
      </DisclosureSummary>
      <div className={styles.foldBody}>{children}</div>
      {claimable ? <Report id={id} ready={ready} /> : null}
    </details>
  );
}

const CLAIMABLE: Readonly<Record<string, true>> = Object.fromEntries(SECTIONS.map(({ key }) => [key, true]));

function Report({ id, ready }: Readonly<{ id: string; ready: ClaimCount }>) {
  useClaimsReport(id, ready);
  return null;
}

function ReadyBadge({ ready }: Readonly<{ ready: ClaimCount }>) {
  if (ready === undefined) return <span className={styles.foldCount}><SkeletonText>Checking</SkeletonText></span>;
  if (ready === "unknown") return <span className={clsx(styles.foldCount, styles.foldUnknown)}>Not checked</span>;
  // The top line already says there is nothing to claim; a row repeats only its number.
  if (ready === 0) return <span className={styles.foldCount}>0<span className="sr"> to claim</span></span>;
  return <Tag variant="live">{`${ready}\u00a0to claim`}</Tag>;
}

export function WaitingAmounts({ queued, manual }: Readonly<{ queued: string | null; manual: string | null }>) {
  if (!queued && !manual) return null;
  return <div className={styles.claimsPart}>
    {queued ? <span>Queued for automatic delivery · <b>{queued}</b></span> : null}
    {manual ? <span>Delivery failed · <b>{manual}</b></span> : null}
    <small>Estimated at current prices across linked wallets</small>
  </div>;
}
