"use client";

import { CoinPostQuantumLink } from "../../../CoinPostQuantumLink.tsx";

import { Button } from "@base-ui/react/button";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import { useEffect, useId, useRef, useState, type RefObject } from "react";

import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { useQuickBuyWait } from "../../../kit/quick-buy-wallet.ts";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { bondingPercent, tileTone } from "../../../kit/Tile.tsx";
import { CardActivity, CardBonding, CardHeadline, CardSub } from "../CardFigures.tsx";
import { changeTrend, holderSell } from "../card-figures.ts";
import { holdersLabel } from "../holder-count-text.ts";
import { missingChange, missingMarketCap, popView, type TradePop } from "../desktop/coin.ts";
import { PortfolioSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import { FirstBuyCue } from "../CoinActivity.tsx";
import { CreatorLine, CreatorPlaceholder } from "../CoinCreatorLine.tsx";
import { phoneStatLines, type StatLine } from "../coin-stats.ts";
import { StatIcon } from "../StatIcon.tsx";
import { LiveRollText } from "../../../kit/LiveRollText.tsx";
import { quickBuyLabel, spokenChange, useBefore, type PhoneCoin, type PhoneQuickBuy } from "./coin.ts";
import styles from "./PhoneCoinCard.module.css";

/** How long a bought card wobbles: the board's `hm-shake` runs 600 ms. */
const SHAKE_MS = 650;

export type PhoneCoinCardProps = Readonly<{
  coin: PhoneCoin;
  /** The screen's one quick-buy amount; null hides the bolt (the pay coin's own card). */
  quickBuy: PhoneQuickBuy | null;
  /** Tapping the bolt. When `quickBuy.enough` is false the screen explains the shortfall. */
  onQuickBuy: (coin: PhoneCoin) => void;
  /** The trader's quick sell for this coin; shown only while they hold it. */
  quickSell?: QuickSellControl;
  busy?: boolean;
  /** The latest trade on this coin; a new `id` pops its bubble once beside the market cap. */
  pop?: TradePop | null;
  /** Counts the user's own finished buys of this coin; each new count wobbles the card once. */
  bought?: number;
  /** A card that came in with "load more": its place in that batch (0 to 6) staggers its fade-in. */
  enter?: number;
}>;

/**
 * A coin in Launches' two-column grid, as a picture card: the 16:10 picture with its HOT pill and
 * price line, the bonding bar, the name (its one identifier: the ticker is spoken, not drawn),
 * `holders · age`, the creator's line, the live market cap
 * with its change, and the coin's activity figures (an empty volume left out). The card is one link; quick buy and Sell ride the
 * picture's corner, shown on hover or focus (always on touch screens).
 */
export function PhoneCoinCard({ coin, quickBuy, onQuickBuy, quickSell, busy = false, pop, bought = 0, enter }: PhoneCoinCardProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const before = useBefore(coin);
  useShake(wrap, bought);
  const explained = !coin.marketCap || !coin.change;
  // The outside lines enter with the card only if they were there from the start; lines that move
  // out later (a reading went missing) just appear.
  const [explainedAtEntry] = useState(explained);
  const figures = <>
    <CardHeadline before={before} change={coin.change} explain={explained} marketCap={coin.marketCap} missing={missingMarketCap(coin)} missingChange={missingChange(coin)} period={coin.changePeriod} standout={coin.standout} tick={coin.tick ?? 0} />
    <CardActivity activity={coin.activity} firstBuyCue={false} pinkVolume={coin.standout?.volume} />
  </>;
  return (
    <div className={`lg-cw ${styles.card}`} ref={wrap}>
      <Link className={`lg-card${enter === undefined ? "" : ` k-new ${styles.enter}`}`} data-enter={enter} href={coin.href}>
        <CardPicture coin={coin} pop={pop} />
        {coin.progress === null ? null : <CardBonding progress={coin.progress} />}
        <span className="lg-nm k-name">
          <span>{coin.name}</span>
          {coin.verified ? <VerifiedMark /> : null}
          {/* The pill itself rides the picture, which is hidden whole; this is what speaks it. */}
          {coin.hot ? <span className="vh">, hot</span> : null}
        </span>
        <CardSub age={coin.age} holderChange={coin.holderChange} holders={coin.holders} pinkHolders={coin.standout?.holders} />
        {explained ? null : figures}
        <span className="vh">{spokenCard(coin)}</span>
      </Link>
      {/* A missing reading opens its reason on a tap, so its lines sit outside the link (no button in a
          link); the link still covers the whole card (PhoneCoinCard.module.css) and they enter with it. */}
      {explained ? <div className={`${styles.explained}${enter === undefined || !explainedAtEntry ? "" : ` k-new ${styles.enter}`}`} data-enter={explainedAtEntry ? enter : undefined}>{figures}</div> : null}
      <div className={styles.creatorAndPublication}>
        <CardCreator coin={coin} />
        {coin.postQuantum ? <CoinPostQuantumLink coinName={coin.name} digest={coin.postQuantum} size="sm" /> : null}
      </div>
      <CardStats coin={coin} firstBuy={coin.activity?.firstBuy ? { quickBuy, onPress: () => { if (!busy) onQuickBuy(coin); } } : undefined} />
      <CardActions busy={busy} coin={coin} quickBuy={quickBuy} sell={holderSell(quickSell)} onQuickBuy={onQuickBuy} />
    </div>
  );
}

/** Quick buy and (for a holder) Sell over the picture's corner, outside the link. */
function CardActions({ coin, quickBuy, sell, busy, onQuickBuy }: Readonly<{
  coin: PhoneCoin;
  quickBuy: PhoneQuickBuy | null;
  sell?: QuickSellControl;
  busy: boolean;
  onQuickBuy: (coin: PhoneCoin) => void;
}>) {
  // While the signing wallet loads, a bolt that signs says so instead of buying (see `quick-buy-wallet.ts`).
  const wait = useQuickBuyWait(quickBuy?.signs ?? false);
  if (!quickBuy && !sell) return null;
  const buyLabel = quickBuy ? quickBuyLabel(quickBuy, coin.name) : undefined;
  return (
    <span className={styles.actions}>
      {quickBuy ? (
        <Button aria-busy={busy} aria-describedby={wait?.id} aria-label={buyLabel} className={`lg-qb ${styles.buy}`}
          data-unavailable={wait !== null || !quickBuy.enough || undefined}
          onClick={() => {
            if (!busy) onQuickBuy(coin);
          }} title={wait?.text ?? buyLabel}>
          <span>
            <svg aria-hidden="true" fill="none" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="16">
              <path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12z" />
            </svg>
            <span className={styles.amount}>{quickBuy.amount}</span>
          </span>
        </Button>
      ) : null}
      {sell ? <span className={styles.sell}><PortfolioSell card compact name={coin.name} {...sell} /></span> : null}
    </span>
  );
}

/**
 * The creator line, outside the card's link so a wallet creator's copy control is its own press.
 * It always holds its 22 px row (empty for an unknown creator, a placeholder while loading).
 */
function CardCreator({ coin }: Readonly<{ coin: PhoneCoin }>) {
  if (coin.statsPending) return <CreatorPlaceholder className={styles.creator} />;
  return coin.creator ? <CreatorLine className={styles.creator} creator={coin.creator} /> : <span aria-hidden="true" className={styles.creator} />;
}

function StatItem({ line }: Readonly<{ line: StatLine }>) {
  return (
    <li data-sold={line.sold || undefined} data-wide={line.word ? undefined : true}>
      <StatIcon kind={line.icon} />
      {line.sold || !line.word ? <span aria-hidden="true">{line.text}{line.old ? <span className={styles.old}> old</span> : null}</span> : <>
        <span aria-hidden="true">{line.word}</span>
        <b aria-hidden="true" data-tone={line.tone}><LiveRollText text={line.text} />{line.old ? <span className={styles.old}> old</span> : null}</b>
      </>}
      <span className="vh">{line.say}</span>
    </li>
  );
}

/**
 * The card's bottom slot, always 44 px tall so every card in the two-column grid ends on the same
 * line: the `First buy` cue for a coin nobody has traded, the `Stats` toggle, both side by side,
 * or nothing. The open list draws over the card under its picture, so opening it moves neither
 * this card nor its neighbour and leaves the picture's ⚡ in reach; a tap outside it or Escape
 * closes it. Closed, it is not rendered at all, so no hidden figure rolls.
 */
function CardStats({ coin, firstBuy }: Readonly<{ coin: PhoneCoin; firstBuy?: Readonly<{ quickBuy: PhoneQuickBuy | null; onPress: () => void }> }>) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const slot = useRef<HTMLSpanElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const lines = phoneStatLines(coin);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const list = document.getElementById(id);
      if (event.target instanceof Node && !slot.current?.contains(event.target) && !list?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [id, open]);
  const press = firstBuy?.quickBuy ? { label: `First buy: ${quickBuyLabel(firstBuy.quickBuy, coin.name)}`, onPress: firstBuy.onPress } : undefined;
  const cue = firstBuy ? <FirstBuyCue className={styles.firstBuy} press={press} /> : null;
  if (lines.length === 0) return <span aria-hidden={cue ? undefined : true} className={styles.slot}>{cue}</span>;
  return (
    <span className={styles.slot} ref={slot}>
      {cue}
      <Button aria-controls={open ? id : undefined} aria-expanded={open} aria-label={`Stats for ${coin.name}`} className={styles.statsToggle} onClick={() => setOpen((was) => !was)} ref={toggle}>
        <StatIcon kind="top10" />
        <span>Stats</span>
        <svg aria-hidden="true" className={styles.chevron} fill="none" height="10" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 12 12" width="10">
          <path d="m3 4.5 3 3 3-3" />
        </svg>
      </Button>
      {open ? (
        <ul className={`num ${styles.statList}`} id={id}>
          {lines.map((line) => <StatItem key={line.key} line={line} />)}
        </ul>
      ) : null}
    </span>
  );
}

/** The 16:10 picture: the coin's image (or letter), its price line, the HOT pill and the trade pop. */
function CardPicture({ coin, pop }: Readonly<{ coin: PhoneCoin; pop?: TradePop | null }>) {
  const images = useCoinImages();
  const logo = coinLogoUrl(coin.logo, undefined, images.failed);
  const bubble = pop ? popView(pop) : null;
  return (
    <span aria-hidden="true" className={`lg-img ${styles.img}`} data-tone={coin.tone ?? tileTone(coin.key)}>
      {logo ? (
        // Public metadata can use any HTTPS host; the picture's ratio reserves the size.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" className={styles.logo} data-coin-img="" decoding="async" key={logo} referrerPolicy="no-referrer" src={logo}
          onError={() => images.fail(logo)} onLoad={({ currentTarget }) => { currentTarget.dataset.ready = ""; }}
          ref={(image) => settledImage(image, logo, images.fail)} />
      ) : <span className="lg-l">{[...coin.symbol][0] ?? ""}</span>}
      {hasSpark(coin.spark) ? <Sparkline form="image" trend={changeTrend(coin.change)} values={coin.spark} /> : null}
      {coin.hot ? <HotTag form="image" /> : null}
      {pop && bubble ? <i className="hm-pop" data-side={pop.side} data-tier={bubble.tier} key={pop.id}>{bubble.text}</i> : null}
    </span>
  );
}

/** What the link says after the name: the figures the card draws, in its order. */
function spokenCard(coin: PhoneCoin): string {
  const parts = [coin.symbol];
  if (coin.holders != null && coin.holders > 0) parts.push(holdersLabel(coin.holders));
  if (coin.age) parts.push(`${coin.age} old`);
  if (coin.marketCap) parts.push(`market cap ${coin.marketCap}`);
  if (coin.change) parts.push(`${spokenChange(coin.change)} in ${coin.changePeriod ?? "24 hours"}`);
  if (coin.progress !== null) parts.push(`bonding ${bondingPercent(coin.progress)}%`);
  // The activity line under it speaks its own figures (inside the link, or after it beside a missing reading's reason),
  // and the creator's line after the link speaks the creator.
  return `, ${parts.join(", ")}`;
}

/** The user's own buy wobbles the card once; kit.css drops it under reduced motion. */
function useShake(wrap: RefObject<HTMLDivElement | null>, bought: number) {
  const seen = useRef(bought);
  useEffect(() => {
    const node = wrap.current;
    if (bought === seen.current || !node) return;
    seen.current = bought;
    node.classList.add("hm-shake");
    const timer = setTimeout(() => node.classList.remove("hm-shake"), SHAKE_MS);
    return () => {
      clearTimeout(timer);
      node.classList.remove("hm-shake");
    };
  }, [bought, wrap]);
}
