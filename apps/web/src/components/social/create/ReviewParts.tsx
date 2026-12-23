"use client";

import { useId, useState, type ReactNode } from "react";

import { CopyButton } from "#web/components/blast-ui/CopyButton.tsx";
import { FactRows, FormSection, type FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import { CoinMark } from "./fields";
import styles from "./review-parts.module.css";

/** A wallet that gets a share, named after it, so a long name never hides the share: "1. 3% · Marketing". */
export type ReviewWallet = Readonly<{ label: string; address: string }>;

/** One group of a review: what it comes to on its own line, and every value behind it. */
export type ReviewGroup = Readonly<{
  title: string;
  value: ReactNode;
  rows: readonly FormFact[];
  wallets: readonly ReviewWallet[];
  /** The creator's own words, shown whole above the rows. */
  said?: readonly string[];
  /** Something in it must be put right first: "Check fees". */
  warning?: string;
}>;

/** The coin as traders will meet it: its banner, its picture, its name, and what it trades against or is part of. */
export function ReviewHead({ draft, logo, banner, sub, sheet, titleId, titleRef, readAs }: Readonly<{
  draft: Readonly<{ name: string; symbol: string }>;
  logo: string | null;
  banner: string | null | undefined;
  sub: ReactNode;
  /** It is a sheet's title: the sheet's close button stands in its corner. */
  sheet?: true;
  titleId?: string;
  titleRef?: (node: HTMLHeadingElement | null) => void;
  /** Said before the name to a screen reader: "Review launch: ". */
  readAs?: string;
}>) {
  return <div className={styles.head} data-sheet={sheet}>
    {/* eslint-disable-next-line @next/next/no-img-element -- the creator's uploaded banner */}
    {banner ? <img alt="Coin banner" data-banner="" height={512} src={banner} width={1536} /> : null}
    <div className={styles.coin}>
      <CoinMark draft={draft} logo={logo} size="s56" />
      <div>
        <h2 id={titleId} ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{readAs ? <span className="vh">{readAs}</span> : null}{draft.name.trim() || "No name yet"}</h2>
        <span>{sub}</span>
      </div>
    </div>
  </div>;
}

/** Each group on one line; a press shows every value in it. */
export function ReviewGroups({ groups }: Readonly<{ groups: readonly ReviewGroup[] }>) {
  const id = useId();
  const [open, setOpen] = useState<string | null>(null);
  return groups.map(({ title, value, rows, wallets, said = [], warning }, index) => (
    <FormSection id={`${id}-${index}`} key={title} label={title} onToggle={() => setOpen(open === title ? null : title)} open={open === title} value={value} warning={warning}>
      <Said words={said} />
      <FactRows rows={[...rows, ...wallets.map(({ label, address }) => ({ label, value: address ? <FullAddress address={address} owner={label} /> : null, wide: true as const }))]} />
    </FormSection>
  ));
}

/** The letters a link has beside its name on a small phone. A longer one is read whole under it, as an address is. */
const LINK_ROOM = 24;

/** Links as they are published; one that was not given has no row. */
export function linkRows(links: readonly (readonly [label: string, value: string | null | undefined])[]): readonly FormFact[] {
  return links.flatMap(([label, value]) => (value ? [{ label, value: <span className={styles.link}>{value}</span>, ...(value.length > LINK_ROOM && { wide: true as const }) }] : []));
}

/** The creator's own words, whole. */
function Said({ words }: Readonly<{ words: readonly string[] }>): ReactNode {
  const said = words.filter((line) => line.trim());
  return said.length > 0 ? <div className={styles.said}>{said.map((line) => <div key={line}>{line}</div>)}</div> : null;
}

/** The last look before it is fixed, so nothing of the address is left out. */
function FullAddress({ address, owner }: Readonly<{ address: string; owner: string }>) {
  return <span className={styles.address}>{address}<CopyButton label={`Copy address of ${owner}: ${address}`} title="Copy this address" onCopy={async () => { await navigator.clipboard.writeText(address); return true; }} /></span>;
}
