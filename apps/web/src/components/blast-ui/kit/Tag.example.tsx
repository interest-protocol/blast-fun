import clsx from "clsx";
import type { KitExample } from "./catalog/example.ts";
import styles from "./Tag.example.module.css";
import { BlastTag, HotTag, Tag, TagButton, VerifiedMark } from "./Tag.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "./KitPopover.tsx";

/** The desktop rich row's copy-address button, as the board draws it after the ticker. */
function CopyAddress({ name }: Readonly<{ name: string }>) {
  return (
    // eslint-disable-next-line blast-ui/shared-controls -- the board's copy control, drawn as plain markup until the row block owns it
    <button aria-label={`Copy ${name} address`} className="lr2-cp" data-on="false" title="Copy address" type="button">
      <svg aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
        <rect height="11" rx="2.5" width="11" x="9" y="9" />
        <path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" />
      </svg>
    </button>
  );
}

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
              <CopyAddress name="Radial" />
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
              <CopyAddress name="Ember" />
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
