import { useState } from "react";

import { AvatarBall, buyerTone } from "../../../kit/AvatarBall.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { CheckIcon, PeopleIcon, RocketIcon, ScheduleIcon } from "../../../Icons.tsx";
import { ProgressBar } from "../../../ProgressBar.tsx";
import { SkeletonText } from "../../../Skeleton.tsx";
import { holdersLabel } from "../holder-count-text.ts";
import type { SaleRaise } from "../sale-raise.ts";
import type { DesktopCoin } from "./coin.ts";
import { RiskLine } from "./RiskLine.tsx";
import styles from "./DesktopCoinRow.module.css";

/** A figure of the sale's launch. `warning` is the level it raises the Risk to, which paints it. */
export type SaleFigure = Readonly<{ text: string; warning?: string }>;

export type SaleBackerLine = Readonly<{ key: string; name: string; avatar: string | null; followed: boolean; amount: string; when: string }>;

/** What the sale's own read adds to its row, every figure already written. Null for one the read did not answer. */
export type SaleFacts = Readonly<{
  /** The raise from the opening to now, evenly spaced. */
  line: readonly number[] | null;
  /** A sale with an allowlist that has since opened to everyone. */
  openToAll: boolean;
  price: SaleFigure | null;
  pool: SaleFigure | null;
  team: SaleFigure | null;
  /** How long a backer's own coins take to unlock: "You vest 12 mo", or that it is unknown. Null when they are paid at once, and when nothing was read. */
  yours: string | null;
  top10: SaleFigure | null;
  /** Null while the people the viewer follows are still read. */
  backers: readonly SaleBackerLine[] | null;
  level: string;
  reason: string | null;
}>;

const BACKER_LINES = 3;

/**
 * A coin still raising has no market to read, so its preview answers what a backer asks: will it fill, is the price
 * good, and who can sell on me. `facts` is null while the sale is read, and absent where nobody reads it.
 */
export function PresaleDetails({ presale, progress, facts }: Readonly<{
  presale: SaleRaise;
  progress: DesktopCoin["progress"];
  facts?: SaleFacts | null;
}>) {
  // The room is set by the row's own count as the preview opens, so neither the read nor a new backer moves anything.
  const [backed] = useState(presale.backers);
  return <>
    <section className={styles.details}>
      <h3><ScheduleIcon name="next" />Presale</h3>
      {facts !== undefined && backed > 0 && <div className={styles.raiseLine}>
        {facts?.line && <Sparkline values={facts.line} trend="up" form="table" />}
      </div>}
      {progress != null && <ProgressBar pct={progress} small />}
      <div>Raised<b>{raisedText(presale, progress)}</b></div>
      <div>{joinText(presale, facts?.openToAll)}<b>{presale.clock}</b></div>
      {facts === undefined && <div>Backers<b>{presale.backers.toLocaleString("en-US")}</b></div>}
    </section>
    {facts !== undefined && <>
      <LaunchDetails facts={facts} backed={backed > 0} />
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

function LaunchDetails({ facts, backed }: Readonly<{ facts: SaleFacts | null; backed: boolean }>) {
  const figure = (key: "price" | "pool" | "team" | "top10", size: string) => {
    if (!facts) return <b><SkeletonText>{size}</SkeletonText></b>;
    const known = facts[key];
    // Home never draws a dash: a figure the read did not answer says so.
    return <b className={styles.risk} data-level={known ? known.warning : "Unrated"}>{known?.text ?? "Unknown"}</b>;
  };
  return <section className={styles.details}>
    <h3><RocketIcon />At launch{facts?.yours && <b className={styles.yours}>{facts.yours}</b>}</h3>
    <div>Price vs entry{figure("price", "+63.3%")}</div>
    <div>Pool{figure("pool", "$13.1K")}</div>
    <div>Team{figure("team", "19.0% · unlocked")}</div>
    {backed && <div>Top 10 backers{figure("top10", "12.3%")}</div>}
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
