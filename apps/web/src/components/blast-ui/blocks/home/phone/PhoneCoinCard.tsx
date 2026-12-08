"use client";

import { Button } from "@base-ui/react/button";
import { RouteLink as Link } from "../../../NavigationLink.tsx";
import { useContext, useEffect, useId, useRef, useState, type RefObject } from "react";

import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { RollText } from "../../../kit/Delta.tsx";
import { NoFigure } from "../../../kit/Figures.tsx";
import { QUICK_BUY_WALLET_PENDING_TEXT, QuickBuyWalletPending } from "../../../kit/quick-buy-wallet.ts";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { tileTone } from "../../../kit/Tile.tsx";
import { HolderCount } from "../HolderCount.tsx";
import { missingMarketCap, popView, type TradePop } from "../desktop/coin.ts";
import { CoinActivity, FirstBuyCue } from "../CoinActivity.tsx";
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
  busy?: boolean;
  /** The latest trade on this coin; a new `id` pops its bubble once beside the market cap. */
  pop?: TradePop | null;
  /** Counts the user's own finished buys of this coin; each new count wobbles the card once. */
  bought?: number;
  /** A card that came in with "load more": its place in that batch (0 to 6) staggers its fade-in. */
  enter?: number;
}>;

/**
 * A coin in Launches' two-column grid: the tinted square with the coin's letter and its line,
 * the name, ticker and creator, and the live market cap with the coin's age. The card is one
 * link; the bolt in its corner buys.
 */
export function PhoneCoinCard({ coin, quickBuy, onQuickBuy, busy = false, pop, bought = 0, enter }: PhoneCoinCardProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const before = useBefore(coin);
  const images = useCoinImages();
  const logo = coinLogoUrl(coin.logo, undefined, images.failed);
  useShake(wrap, bought);
  return (
    <div className={`lg-cw ${styles.card}`} ref={wrap}>
      <Link className={`lg-card${enter === undefined ? "" : ` k-new ${styles.enter}`}`} data-enter={enter} href={coin.href}>
        <span aria-hidden="true" className={`lg-img ${styles.img}`} data-tone={coin.tone ?? tileTone(coin.key)}>
          {logo ? (
            // Public metadata can use any HTTPS host; the square reserves the size.
            // eslint-disable-next-line @next/next/no-img-element
            <img alt="" className={styles.logo} data-coin-img="" decoding="async" key={logo} referrerPolicy="no-referrer" src={logo}
              onError={() => images.fail(logo)} onLoad={({ currentTarget }) => { currentTarget.dataset.ready = ""; }}
              ref={(image) => settledImage(image, logo, images.fail)} />
          ) : <span className="lg-l">{[...coin.symbol][0] ?? ""}</span>}
          {hasSpark(coin.spark) ? <Sparkline form="image" values={coin.spark} /> : null}
          {coin.hot ? <HotTag form="image" /> : null}
        </span>
        <span className="lg-nm k-name">
          <span>{coin.name}</span>
          {coin.verified ? <VerifiedMark /> : null}
          {/* The pill itself rides the picture, which is hidden whole; this is what speaks it. */}
          {coin.hot ? <span className="vh">, hot</span> : null}
        </span>
        <span className={`lg-sub ${styles.byline}`}>
          <span className={styles.identity}>{coin.symbol}</span>
          <HolderCount change={coin.holderChange} count={coin.holders} />
        </span>
        <CardMarketCap before={before.marketCap} coin={coin} pop={pop} />
        <CoinActivity activity={coin.activity} firstBuyCue={false} />
      </Link>
      <CardCreator coin={coin} />
      <CardStats coin={coin} firstBuy={coin.activity?.firstBuy ? { quickBuy, onPress: () => { if (!busy) onQuickBuy(coin); } } : undefined} />
      {quickBuy ? <CardQuickBuy busy={busy} coin={coin} onQuickBuy={onQuickBuy} quickBuy={quickBuy} /> : null}
    </div>
  );
}

function CardQuickBuy({ busy, coin, onQuickBuy, quickBuy }: Readonly<{
  busy: boolean;
  coin: PhoneCoin;
  onQuickBuy: PhoneCoinCardProps["onQuickBuy"];
  quickBuy: PhoneQuickBuy;
}>) {
  const walletPendingDescription = useContext(QuickBuyWalletPending);
  const walletPending = walletPendingDescription !== null;
  const label = quickBuyLabel(quickBuy, coin.name);
  return (
    <Button aria-busy={busy} aria-describedby={walletPendingDescription ?? undefined}
      aria-label={label} className={`lg-qb ${styles.buy}`} data-unavailable={walletPending || !quickBuy.enough || undefined}
      onClick={() => {
        if (!busy) onQuickBuy(coin);
      }} title={walletPending ? QUICK_BUY_WALLET_PENDING_TEXT : label}>
      <span>
        <svg aria-hidden="true" fill="none" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24" width="16">
          <path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12z" />
        </svg>
      </span>
    </Button>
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
    <li data-sold={line.sold || undefined}>
      <StatIcon kind={line.icon} />
      {line.sold || !line.word ? <span aria-hidden="true">{line.text}</span> : <>
        <span aria-hidden="true">{line.word}</span>
        <b aria-hidden="true" data-tone={line.tone}><LiveRollText text={line.text} />{line.old ? <span className={styles.old}> old</span> : null}</b>
      </>}
      <span className="vh">{line.say}</span>
    </li>
  );
}

/**
 * The card's bottom slot, always 44 px tall so every card in the two-column grid ends on the same
 * line: the `Stats` toggle, the `First buy` cue for a coin nobody has traded, or nothing. The
 * open list draws over the card in place, so opening it moves neither this card nor its
 * neighbour; closed, it is not rendered at all, so no hidden figure rolls.
 */
function CardStats({ coin, firstBuy }: Readonly<{ coin: PhoneCoin; firstBuy?: Readonly<{ quickBuy: PhoneQuickBuy | null; onPress: () => void }> }>) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const lines = phoneStatLines(coin);
  if (firstBuy) {
    const press = firstBuy.quickBuy ? { label: `First buy: ${quickBuyLabel(firstBuy.quickBuy, coin.name)}`, onPress: firstBuy.onPress } : undefined;
    return <span className={styles.slot}><FirstBuyCue className={styles.firstBuy} press={press} /></span>;
  }
  if (lines.length === 0) return <span aria-hidden="true" className={styles.slot} />;
  return (
    <span className={styles.slot}>
      <Button aria-controls={open ? id : undefined} aria-expanded={open} aria-label={`Stats for ${coin.name}`} className={styles.statsToggle} onClick={() => setOpen((was) => !was)}>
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

/** The market cap line: the trade bubble, the rolling figure and the age, one spoken sentence. */
function CardMarketCap({ coin, before, pop }: Readonly<{ coin: PhoneCoin; before: string | undefined; pop?: TradePop | null }>) {
  const bubble = pop ? popView(pop) : null;
  const { marketCap, change, age } = coin;
  return (
    <span className="lg-mcl num">
      {pop && bubble ? <i aria-hidden="true" className="hm-pop" data-side={pop.side} data-tier={bubble.tier} key={pop.id}>{bubble.text}</i> : null}
      {marketCap ? <b aria-hidden="true"><RollText before={before} text={marketCap} tick={coin.tick ?? 0} /></b> : <NoFigure {...missingMarketCap(coin)} />}
      <span aria-hidden="true">{marketCap ? (age ? " MC · " : " MC") : null}{age ? <span>{age}</span> : null}</span>
      <span className="vh">
        {marketCap ? <>Market cap <span>{marketCap}</span></> : null}
        {change ? <>{marketCap ? ", " : null}<span>{spokenChange(change)}</span></> : null}
        {age ? <>{marketCap || change ? ", " : null}<span>{age}</span> old</> : null}
      </span>
    </span>
  );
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
