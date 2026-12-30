"use client";

import { useConfirmedBuy } from "../use-confirmed-buy.ts";

import { CoinMedia } from "#web/components/blast-ui/CoinMedia.tsx";

import { TradeBubble, TradeFlash } from "../TradeFlash.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { CoinPostQuantumLink } from "../../../CoinPostQuantumLink.tsx";

import { IntentLink as Link } from "../../../NavigationLink.tsx";
import { useRef, useState } from "react";

import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { CopyControl } from "../../../kit/CopyControl.tsx";
import { holdersText } from "../holder-count-text.ts";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { coinInitial } from "../../../coin-artwork-identity.ts";
import { bondingPercent, tileFace, tileTone } from "../../../kit/Tile.tsx";
import { LastTrade } from "../CoinActivity.tsx";
import { CardBonding, CardHeadline, SaleHeadline } from "../CardFigures.tsx";
import { PaidMark, usePaidCoin } from "../PaidMark.tsx";
import { PresaleTag } from "../PresaleTag.tsx";
import { saleRaiseWords } from "../sale-raise.ts";
import { changeTrend, lastTradeLabel } from "../card-figures.ts";
import { leadFigure, missingChange, missingMarketCap, tradeDescription, type TradePop } from "../desktop/coin.ts";
import { useCardSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import { phoneCoinLink, quickBuyLabel, spokenChange, useBefore, type PhoneCoin, type PhoneQuickBuy } from "./coin.ts";
import tradeStyles from "../../../kit/QuickTrade.module.css";
import styles from "./PhoneCoinCard.module.css";

export type PhoneCoinCardProps = Readonly<{
  expanded?: boolean;
  coin: PhoneCoin;
  /** The screen's one quick-buy amount; null hides Quick Buy on the pay coin's own card. */
  quickBuy: PhoneQuickBuy | null;
  /** When `quickBuy.enough` is false, tapping Quick Buy explains the shortfall. */
  onQuickBuy: (coin: PhoneCoin) => void;
  pinned?: boolean;
  /** The trader's quick sell for this coin; shown only while they hold it. */
  quickSell?: QuickSellControl;
  busy?: boolean;
  /** The latest trade on this coin; a new `id` pops its bubble once beside the market cap. */
  pop?: TradePop | null;
  /** Counts the user's own finished buys of this coin; each new count lights the bolt once. */
  bought?: number;
  /** A card that came in with "load more": its place in that batch (0 to 6) staggers its fade-in. */
  enter?: number;
}>;

/**
 * Launches' picture grid is a discovery surface: square artwork, name and age,
 * market cap and change, and bonding progress while a curve is filling.
 */
export function PhoneCoinCard({ expanded, coin, quickBuy, onQuickBuy, quickSell, pinned = false, busy = false, pop, bought = 0, enter }: PhoneCoinCardProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const sellAction = useCardSell(coin.name, quickSell, pinned);
  const before = useBefore(coin);
  const paid = usePaidCoin(coin.key);
  useConfirmedBuy(wrap, bought);
  const explained = !coin.presale && (!leadFigure(coin) || !coin.change);
  // The outside lines enter with the card only if they were there from the start; lines that move
  // out later (a reading went missing) just appear.
  const [explainedAtEntry] = useState(explained);
  const headline = <Headline before={before} coin={coin} explained={explained} />;
  return (
    <div className={clsx("lg-cw", styles.card)} ref={wrap}>
      <TradeFlash pop={pop} />
      <Link {...phoneCoinLink(coin)} aria-description={tradeDescription(pop)} className={clsx(kitSlots.phoneCard, enter === undefined ? "" : clsx(kitSlots.enter, styles.enter))} data-enter={enter}>
        <CardPicture coin={coin} pop={pop} />
        {coin.progress === null ? null : <CardBonding progress={coin.progress} />}
        <CardIdentity coin={coin} />
        {expanded && <span className={styles.symbol}>{coin.symbol}</span>}
        {explained ? null : headline}
        <span className="vh">{spokenCard(coin)}</span>
      </Link>
      {/* A missing reading opens its reason on a tap, so its lines sit outside the link (no button in a
          link); the link still covers the whole card (PhoneCoinCard.module.css) and they enter with it. */}
      {explained ? <div className={clsx(styles.explained, entryAnimation(enter, explainedAtEntry))} data-enter={explainedAtEntry ? enter : undefined}>{headline}</div> : null}
      {paid && <PaidMark coin={coin.name} className={styles.paid} />}
      {coin.postQuantum ? <CoinPostQuantumLink artwork coinName={coin.name} digest={coin.postQuantum} /> : null}
      {expanded && <CardActivity coin={coin} />}
      <CardActions expanded={expanded} busy={busy} coin={coin} quickBuy={quickBuy} sell={sellAction} onQuickBuy={onQuickBuy} />
    </div>
  );
}

function CardIdentity({ coin }: { coin: PhoneCoin }) {
  const age = coin.presale?.clock ?? coin.age;
  return (
    <span className={clsx("lg-nm k-name", styles.identity)}>
      <span>{coin.name}</span>
      {coin.verified || coin.verifiedCommunity ? <VerifiedMark community={coin.verifiedCommunity} /> : null}
      {/* The pill itself rides the picture, which is hidden whole; this is what speaks it. */}
      {coin.hot ? <span className="vh">, hot</span> : null}
      {age ? <span aria-hidden="true" className={clsx("num", styles.age)}>{age}</span> : null}
    </span>
  );
}

function Headline({ coin, before, explained }: Readonly<{ coin: PhoneCoin; before: ReturnType<typeof useBefore>; explained: boolean }>) {
  if (coin.presale) return <SaleHeadline presale={coin.presale} />;
  return <CardHeadline before={before} change={coin.change} explain={explained} marketCap={leadFigure(coin)?.text ?? null} thinCap={coin.thinCap} missing={missingMarketCap(coin)} missingChange={missingChange(coin)} period={coin.changePeriod} tick={before.tick} />;
}

function CardActivity({ coin }: { coin: PhoneCoin }) {
  const { lastTrade, tradeSides, volume } = coin.activity ?? {};
  return <>
    {coin.address && <CopyControl className={styles.copy} aria-label={`Copy ${coin.name} address`} value={coin.address} />}
    <div className={styles.activity}>
      <span>{coin.presale ? <>Backers<strong>{holdersText(coin.presale.backers)}</strong></>
        : coin.holders != null && <>Holders<strong>{holdersText(coin.holders)}</strong></>}</span>
      <span>{lastTrade ? <>{lastTradeLabel(lastTrade)}<strong aria-label={lastTrade.label}><LastTrade labelled trade={lastTrade} /></strong></> : volume?.text && <>Vol {volume.window}<strong>{volume.text}</strong></>}</span>
      <span>{tradeSides && <>Buy / Sell<strong aria-label={tradeSides.label}>
        <span className={styles.buys}>{tradeSides.buys}</span> <span className={styles.sells}>{tradeSides.sells}</span>
      </strong></>}</span>
    </div>
  </>;
}

/** Quick buy and (for a holder) Sell over the picture's corner, outside the link. */
function CardActions({ expanded, coin, quickBuy, sell, busy, onQuickBuy }: Readonly<{
  expanded?: boolean;
  coin: PhoneCoin;
  quickBuy: PhoneQuickBuy | null;
  sell: ReturnType<typeof useCardSell>;
  busy: boolean;
  onQuickBuy: (coin: PhoneCoin) => void;
}>) {
  if (!quickBuy && !sell) return null;
  return (
    <span className={clsx(styles.actions, expanded && tradeStyles.phoneActions)}>
      {quickBuy ? (
        <QuickBuy form={expanded ? "phone" : "phone-card"} amount={quickBuy.amount} coin={quickBuy.coin} routed={!quickBuy.enough && quickBuy.routes}
          busy={busy} onIntent={quickBuy.onIntent} disabled={!quickBuy.enough && !quickBuy.routes} signs={quickBuy.signs} presale={Boolean(coin.presale)}
          label={quickBuyLabel(quickBuy, coin.name)} onClick={() => onQuickBuy(coin)} />
      ) : null}
      {sell ? <span className={styles.sell}>{sell}</span> : null}
    </span>
  );
}

/** The artwork, its price line, the HOT pill and the trade pop. */
function CardPicture({ coin, pop }: Readonly<{ coin: PhoneCoin; pop?: TradePop | null }>) {
  const images = useCoinImages();
  const identity = coin.address ?? coin.key;
  const logo = coinLogoUrl(coin.logo, identity, images.failed);
  const face = logo || coin.tone ? null : tileFace(identity);
  return (
    <span aria-hidden="true" className={clsx("lg-img", styles.img, face?.className)} data-face={face?.["data-face"]} data-tone={face ? undefined : (coin.tone ?? tileTone(identity))}>
      {logo ? (
        // Public metadata can use any HTTPS host; the picture's ratio reserves the size.
        <CoinMedia alt="" className={styles.logo} data-coin-img="" decoding="async" loading="lazy" key={logo} referrerPolicy="no-referrer" src={logo}
          onError={() => images.fail(logo)} onLoad={({ currentTarget }) => { currentTarget.dataset.ready = ""; }}
          ref={(image) => settledImage(image, logo, images.fail)} />
      ) : <span className="lg-l">{coinInitial(coin.symbol)}</span>}
      {logo && hasSpark(coin.spark) ? <span aria-hidden="true" className="k-art-fade" /> : null}
      {hasSpark(coin.spark) ? <Sparkline series={coin.sparkSeries} form="image" trend={coin.sparkTrend ?? changeTrend(coin.change)} values={coin.spark} /> : null}
      {coin.hot ? <HotTag form="image" /> : null}
      {coin.presale ? <span className={styles.presale}><PresaleTag allowlisted={coin.presale.allowlisted} /></span> : null}
      <TradeBubble pop={pop} />
    </span>
  );
}

/** What the link says after the name: the figures the card draws, in its order. */
function spokenCard(coin: PhoneCoin): string {
  const parts = [coin.symbol];
  if (coin.presale) return `, ${[...parts, ...saleRaiseWords(coin.presale, coin.progress)].join(", ")}`;
  if (coin.age) parts.push(`${coin.age} old`);
  const lead = leadFigure(coin);
  if (lead) parts.push(`${lead.word} ${lead.text}`);
  if (coin.change) parts.push(`${spokenChange(coin.change)} in ${coin.changePeriod ?? "24 hours"}`);
  if (coin.progress !== null) parts.push(`bonding ${bondingPercent(coin.progress)}%`);
  return `, ${parts.join(", ")}`;
}

function entryAnimation(enter: number | undefined, atEntry: boolean) {
  return enter === undefined || !atEntry ? "" : clsx("k-new", styles.enter);
}
