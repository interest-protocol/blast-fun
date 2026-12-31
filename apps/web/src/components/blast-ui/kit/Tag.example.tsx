import clsx from "clsx";
import type { KitExample } from "./catalog/example.ts";
import styles from "./Tag.example.module.css";
import { sampleWallet } from "../example-coins.ts";
import { CopyControl } from "./CopyControl.tsx";
import { BlastTag, CautionMark, HotTag, Tag, TagButton, VerifiedMark } from "./Tag.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "./KitPopover.tsx";

/** The desktop rich row's second line (price, age, links), so the first line sits where the board's does. */
function SecondLine({ sub, digits, age }: Readonly<{ sub: string; digits: string; age: string }>) {
  return (
    <span className="lr2-l2">
      <span className="num lr2-px"><span>$0.0</span><span className="sb"><span>{sub}</span></span><span>{digits}</span></span>
      <span className="num"><span>{age}</span></span>
    </span>
  );
}

const examples: KitExample[] = [
  {
    // The phone New lane's Radial row: its ticker, then HOT.
    id: "tag-hot-phone",
    title: "HOT, phone rich row",
    frame: "phone",
    height: 80,
    render: () => (
      <div className={clsx("k-card m list", styles.lane)}>
        <a className="k-row m lr-rich" href="#rad">
          <span className="k-row-main">
            <span className="lr-l1">
              <span className="lr-tk">RAD<span className="vh">, Radial</span></span>
              <HotTag form="phone" />
            </span>
          </span>
        </a>
      </div>
    ),
  },
  {
    // The desktop New lane's Radial row.
    id: "tag-hot-desktop",
    title: "HOT, desktop rich row",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={clsx("k-card list", styles.lane)}>
        <div className="k-row lr2">
          <span className="k-row-main">
            <span className="lr2-l1">
              <b><span>RAD</span></b>
              <CopyControl aria-label="Copy Radial address" value={sampleWallet(0x7a3f)} />
              <HotTag form="desktop" href="#rad" tip />
            </span>
            <SecondLine age="2h" digits="126" sub="₄" />
          </span>
        </div>
      </div>
    ),
  },
  {
    // The phone New lane's Ember row: verified by its team.
    id: "tag-verified-phone",
    title: "Verified, phone rich row",
    frame: "phone",
    height: 80,
    render: () => (
      <div className={clsx("k-card m list", styles.lane)}>
        <a className="k-row m lr-rich" href="#ember">
          <span className="k-row-main">
            <span className="lr-l1">
              <span className="lr-tk">EMBER<span className="vh">, Ember</span></span>
              <VerifiedMark />
            </span>
          </span>
        </a>
      </div>
    ),
  },
  {
    // The desktop New lane's Ember row: the small mark after the copy button.
    id: "tag-verified-desktop",
    title: "Verified, desktop rich row",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={clsx("k-card list", styles.lane)}>
        <div className="k-row lr2">
          <span className="k-row-main">
            <span className="lr2-l1">
              <b><span>EMBER</span></b>
              <CopyControl aria-label="Copy Ember address" value={sampleWallet(0x5c3e)} />
              <VerifiedMark size="s" />
            </span>
            <SecondLine age="5h" digits="91" sub="₅" />
          </span>
        </div>
      </div>
    ),
  },
  {
    id: "tag-verified-sizes",
    title: "Verified, small, default, large, unlabelled",
    frame: "both",
    height: 80,
    render: () => (
      <div className={styles.row}>
        <VerifiedMark size="s" />
        <VerifiedMark />
        <VerifiedMark size="l" />
        <VerifiedMark labelled={false} size="s" />
      </div>
    ),
  },
  {
    // The desktop Trending table's first row: Snowball, launched on Blast and team verified. Both
    // marks show their tip on hover and keyboard focus, as Trending draws them.
    id: "tag-blast",
    title: "Launched on Blast helmet and the verified check, with tips (icon only)",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.lane}>
        <div className="tr-r" role="row">
          <span className="tr-c1" role="cell">
            <span className="k-row-main">
              <span className="k-row-title k-name">
                <a className="tr-a" href="#snow"><span>Snowball</span></a>
                <BlastTag tip />
                <VerifiedMark tip />
              </span>
              <span className="k-row-sub"><span>SNOW · 9h</span></span>
            </span>
          </span>
        </div>
      </div>
    ),
  },
  {
    // Hung in front of a column's figure with its tip, and after a figure that starts its line.
    // Only desktop rows link the mark: on a phone it is a plain sign inside the row's own link.
    id: "tag-caution-mark",
    title: "Caution mark on a market cap: before the figure, and inline",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.row}>
        <b className={clsx("num", styles.figure)}><CautionMark href="#brrr" say="Only $144 is behind this market cap" />$3M</b>
        <b className="num">$3M<CautionMark inline say="Only $144 is behind this market cap" /></b>
      </div>
    ),
  },
  {
    id: "tag-pills",
    title: "Pills: default and live",
    frame: "both",
    height: 80,
    render: () => (
      <div className={styles.row}>
        <Tag>Graduated</Tag>
        <Tag variant="live">Live</Tag>
      </div>
    ),
  },
  {
    // A caution tag that opens its reason (the profile PnL record now uses the neutral tag for skipped coins).
    id: "tag-button-caution",
    title: "Caution tag that explains",
    frame: "both",
    height: 160,
    render: () => (
      <KitPopover>
        <KitPopoverTrigger render={<TagButton variant="caution" />}>Excludes QSUI</KitPopoverTrigger>
        <KitPopoverNote side="bottom" align="start">Blast can’t value QSUI, so it is left out of this total.</KitPopoverNote>
      </KitPopover>
    ),
  },
];

export default examples;
