"use client";

import { useState } from "react";

import { AvatarBall, buyerTone } from "../../../kit/AvatarBall.tsx";
import { CheckIcon, PeopleIcon, ScheduleIcon } from "../../../Icons.tsx";
import { ProgressBar } from "../../../ProgressBar.tsx";
import { SkeletonText } from "../../../Skeleton.tsx";
import { holdersLabel } from "../holder-count-text.ts";
import type { SaleRaise } from "../sale-raise.ts";
import type { DesktopCoin } from "./coin.ts";
import { RiskLine } from "./RiskLine.tsx";
import styles from "./DesktopCoinRow.module.css";

export type SaleBackerLine = Readonly<{ key: string; name: string; avatar: string | null; followed: boolean; amount: string; when: string }>;

/** What the sale's own read adds to its row, every figure already written. Null for one the read did not answer. */
export type SaleFacts = Readonly<{
  /** A sale with an allowlist that has since opened to everyone. */
  openToAll: boolean;
  /** What the coin starts trading at, against what backers pay. */
  price: string | null;
  team: string | null;
  /** When a backer gets their own coins. */
  yours: string | null;
  /** Null while the people the viewer follows are still read. */
  backers: readonly SaleBackerLine[] | null;
  level: string;
  reason: string | null;
}>;

const BACKER_LINES = 3;

/**
 * A coin still raising has no market to read, so its preview answers what a backer asks: will it fill, what will I
 * hold, and who is in. The Risk names the worst of the sale's checks; the presale page has them all. `facts` is null while the sale is read, and absent where nobody reads it.
 */
export function PresaleDetails({ presale, progress, facts }: Readonly<{
  presale: SaleRaise;
  progress: DesktopCoin["progress"];
  facts?: SaleFacts | null;
}>) {
  // The room is set by the row's own count as the preview opens, so neither the read nor a new backer moves anything.
  const [backed] = useState(() => presale.backers);
  return <>
    <section className={styles.details}>
      <h3><ScheduleIcon name="next" />Presale</h3>
      {progress != null && <ProgressBar pct={progress} small />}
      <div>Raised<b>{raisedText(presale, progress)}</b></div>
      <div>{joinText(presale, facts?.openToAll)}<b>{presale.clock}</b></div>
      {facts === undefined && <div>Backers<b>{presale.backers.toLocaleString("en-US")}</b></div>}
    </section>
    {facts !== undefined && <>
      <LaunchDetails facts={facts} />
      <BackerDetails count={presale.backers} lines={Math.min(backed, BACKER_LINES)} backers={facts?.backers} />
    </>}
  </>;
}

function raisedText({ raised, target }: SaleRaise, progress: DesktopCoin["progress"]) {
  // A raise in a coin names it once: "73 of 100 SUI".
  const [amount, coin] = raised.split("\u00a0");
  const amounts = `${coin && target.endsWith(`\u00a0${coin}`) ? amount : raised} of ${target}`;
  if (progress == null) return amounts;
  // A raise that has begun never reads as none.
  return `${amounts} · ${progress > 0 && progress < 1 ? "<1" : Math.floor(progress)}%`;
}

function joinText({ allowlisted, over }: SaleRaise, openToAll = false) {
  if (over || allowlisted === undefined) return "Status";
  return allowlisted && !openToAll ? "Allowlist only" : "Anyone can join";
}

const LAUNCH_ROWS = [["Price at launch", "price", "+63%"], ["Team", "team", "19.0% · unlocked"], ["Your coins", "yours", "At launch"]] as const;

function LaunchDetails({ facts }: Readonly<{ facts: SaleFacts | null }>) {
  return <section className={styles.details}>
    {LAUNCH_ROWS.map(([name, key, size]) => <div key={key}>{name}
      {/* Home never draws a dash: a figure the read did not answer says so. */}
      {facts ? <b className={styles.risk} data-level={facts[key] === null ? "Unrated" : undefined}>{facts[key] ?? "Unknown"}</b> : <b><SkeletonText>{size}</SkeletonText></b>}
    </div>)}
    <RiskLine level={facts && facts.level} reason={facts?.reason} />
  </section>;
}

function BackerDetails({ count, lines, backers }: Readonly<{ count: number; lines: number; backers?: SaleFacts["backers"] }>) {
  return <section className={styles.details}>
    <h3><PeopleIcon />{count === 0 ? "No backers yet" : holdersLabel(count, "backer")}</h3>
    {Array.from({ length: lines }, (_, index) => <BackerLine key={index} backer={backers ? backers[index] ?? null : undefined} />)}
  </section>;
}

/** One backer in a line of fixed height. Undefined while it is read. */
function BackerLine({ backer }: Readonly<{ backer?: SaleBackerLine | null }>) {
  if (backer === null) return <div className={styles.backer} />;
  if (!backer) return <div className={styles.backer}><SkeletonText>0x1a2b…9f0e</SkeletonText><b><SkeletonText>$1.2K</SkeletonText></b></div>;
  return <div className={styles.backer}>
    <AvatarBall decorative name={backer.name} src={backer.avatar} tone={buyerTone(backer.key)} size="xs" />
    <span className={styles.backerName}>{backer.name}</span>
    {backer.followed && <><CheckIcon size={12} strokeWidth={2.6} /><span className="sr-only">You follow</span></>}
    <b>{backer.amount}</b>
    <span className={styles.backerTime}>{backer.when}</span>
  </div>;
}
