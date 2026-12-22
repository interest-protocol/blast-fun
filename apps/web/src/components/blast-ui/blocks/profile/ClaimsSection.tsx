"use client";

import clsx from "clsx";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DisclosureSummary } from "../../kit/DisclosureButton.tsx";
import { Chip } from "../../kit/Chip.tsx";
import { Tag } from "../../kit/Tag.tsx";
import { SkeletonLine, SkeletonText } from "../../Skeleton.tsx";
import styles from "./Claims.module.css";

/**
 * How many things a Claims section has ready to claim, per section, so the page can say it once
 * at the top. A section reports `undefined` while its reads are pending and leaves the tally when
 * it unmounts. Keys with a `:` are parts of one section (a linked wallet's launch fees) and only
 * add up into that section's badge, never into the page total on their own.
 */
type Tally = Readonly<{ counts: ReadonlyMap<string, number | undefined>; report: (key: string, ready: number | undefined | null) => void }>;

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
  const [counts, setCounts] = useState<ReadonlyMap<string, number | undefined>>(new Map());
  const report = useCallback((key: string, ready: number | undefined | null) => {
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
export function useClaimsReport(key: string, ready: number | undefined) {
  const { report } = useTally();
  useEffect(() => {
    report(key, ready);
  }, [key, ready, report]);
  useEffect(() => () => report(key, null), [key, report]);
}

/** The sum of every part reported under `prefix`: undefined while any part is pending, or when none reported. */
export function useClaimsPartsTotal(prefix: string): number | undefined {
  const { counts } = useTally();
  const parts = [...counts].filter(([key]) => key.startsWith(prefix));
  if (parts.length === 0 || parts.some(([, ready]) => ready === undefined)) return undefined;
  return parts.reduce((sum, [, ready]) => sum + (ready ?? 0), 0);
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
 * The first render precedes the sections' reports. Wait for a result before showing a zero.
 */
export function ClaimsSummary() {
  const { counts } = useTally();
  const sections = SECTIONS.filter(({ key }) => counts.has(key));
  const pending = !sections.length || sections.some(({ key }) => counts.get(key) === undefined);
  const ready = sections.map((section) => ({ ...section, ready: counts.get(section.key) ?? 0 })).filter((section) => section.ready > 0);
  const total = ready.reduce((sum, section) => sum + section.ready, 0);
  return (
    <div aria-live="polite" className={styles.summary} data-ready={total > 0 ? "" : undefined}>
      <p className={styles.summaryLine}>
        {total > 0 ? <><b className="num">{total}</b> <span>ready<span className={styles.summarySuffix}> to claim</span></span></> : pending ? <SkeletonLine label="Checking your claims" status={false} /> : "Nothing to claim right now"}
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

/**
 * One Claims section: a collapsed row that says what is inside before it opens. `ready` is how
 * many things can be claimed now (`undefined` while pending) and shows as a pink count, or a muted 0. `count` is for a section that only lists (schedules, history):
 * a muted number. `id` names the section for the top line, which counts every section with `ready`.
 */
export function ClaimsSection({ id, title, ready, count, children }: Readonly<{ id: string; title: string; ready?: number; count?: number; children: ReactNode }>) {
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

function Report({ id, ready }: Readonly<{ id: string; ready: number | undefined }>) {
  useClaimsReport(id, ready);
  return null;
}

function ReadyBadge({ ready }: Readonly<{ ready: number | undefined }>) {
  if (ready === undefined) return <span className={styles.foldCount}><SkeletonText>Checking</SkeletonText></span>;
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
