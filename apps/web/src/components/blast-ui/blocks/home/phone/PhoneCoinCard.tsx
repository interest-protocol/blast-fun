"use client";

import { useConfirmedBuy } from "../use-confirmed-buy.ts";

import { CoinMedia } from "#web/components/blast-ui/CoinMedia.tsx";

import { TradeBubble, TradeFlash } from "../TradeFlash.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { CoinPostQuantumLink } from "../../../CoinPostQuantumLink.tsx";

import { IntentLink as Link } from "../../../NavigationLink.tsx";
import { useRef } from "react";

import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { CopyControl } from "../../../kit/CopyControl.tsx";
import { holdersLabel } from "../holder-count-text.ts";
import { QuickBuy } from "../../../kit/QuickBuy.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { Ticker } from "../../../Ticker.tsx";
import { coinInitial } from "../../../coin-artwork-identity.ts";
import { bondingPercent, tileFace, tileTone } from "../../../kit/Tile.tsx";
import { CoinMeta } from "../CoinMeta.tsx";
import { CardBonding, CardHeadline, SaleHeadline } from "../CardFigures.tsx";
import { PaidMark, usePaidCoin } from "../PaidMark.tsx";
import { PresaleTag } from "../PresaleTag.tsx";
import { saleRaiseWords } from "../sale-raise.ts";
import { changeTrend, shownVolume } from "../card-figures.ts";
import { leadFigure, missingChange, missingMarketCap, tradeDescription, type TradePop } from "../desktop/coin.ts";
import { useCardSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import { phoneCoinLink, quickBuyLabel, spokenChange, useBefore, type PhoneCoin, type PhoneQuickBuy } from "./coin.ts";
import tradeStyles from "../../../kit/QuickTrade.module.css";
import styles from "./PhoneCoinCard.module.css";

export type PhoneCoinCardProps = Readonly<{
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
 * A coin in the phone grid, small enough for four on a screen: a wide crop of its picture with its price line, the bonding
 * bar while its curve fills, its ticker with copy and age, the market cap with its change, and one line for who holds it
 * and how much traded, the same line as on a row. The coin page has the rest.
 */
export function PhoneCoinCard({ coin, quickBuy, onQuickBuy, quickSell, pinned = false, busy = false, pop, bought = 0, enter }: PhoneCoinCardProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const sellAction = useCardSell(coin.name, quickSell, pinned);
  const before = useBefore(coin);
  const paid = usePaidCoin(coin.key);
  useConfirmedBuy(wrap, bought);
  return (
    <div className={clsx("lg-cw", styles.card, enter !== undefined && clsx(kitSlots.enter, styles.enter))} data-enter={enter} ref={wrap}>
      <TradeFlash pop={pop} />
      <Link {...phoneCoinLink(coin)} aria-description={tradeDescription(pop)} className={kitSlots.phoneCard}>
        <CardPicture coin={coin} pop={pop} />
        {coin.progress === null ? null : <CardBonding progress={coin.progress} />}
        <span className="vh">{spokenCard(coin)}</span>
      </Link>
      {/* These lines sit outside the link, which still covers the card, because copy and a missing figure's reason are buttons. */}
      <CardTitle coin={coin} />
      <div className={styles.headline}><Headline before={before} coin={coin} /></div>
      <CoinMeta board activity={coin.activity} backers={coin.presale?.backers} holderChange={coin.holderChange} holders={coin.holders} oneLine standout={coin.standout} />
      {paid && <PaidMark coin={coin.name} className={styles.paid} />}
      <CardActions busy={busy} coin={coin} quickBuy={quickBuy} sell={sellAction} onQuickBuy={onQuickBuy} />
    </div>
  );
}

function CardTitle({ coin }: { coin: PhoneCoin }) {
  const age = coin.presale?.clock ?? coin.age;
  return (
    <div className={styles.title}>
      <b aria-hidden="true" className={styles.symbol}><Ticker bare symbol={coin.symbol} /></b>
      {coin.verified || coin.verifiedCommunity ? <VerifiedMark community={coin.verifiedCommunity} /> : null}
      {coin.address && <CopyControl className={styles.copy} aria-label={`Copy ${coin.name} address`} value={coin.address} />}
      {coin.postQuantum ? <CoinPostQuantumLink coinName={coin.name} digest={coin.postQuantum} size="sm" /> : null}
      {age ? <span aria-hidden="true" className={clsx("num", styles.age)}>{age}</span> : null}
    </div>
  );
}

function Headline({ coin, before }: Readonly<{ coin: PhoneCoin; before: ReturnType<typeof useBefore> }>) {
  if (coin.presale) return <SaleHeadline presale={coin.presale} />;
  return <CardHeadline before={before} change={coin.change} explain marketCap={leadFigure(coin)?.text ?? null} thinCap={coin.thinCap} missing={missingMarketCap(coin)} missingChange={missingChange(coin)} period={coin.changePeriod} tick={before.tick} />;
}

/** Quick buy and (for a holder) Sell along the card's foot, outside the link. */
function CardActions({ coin, quickBuy, sell, busy, onQuickBuy }: Readonly<{
  coin: PhoneCoin;
  quickBuy: PhoneQuickBuy | null;
  sell: ReturnType<typeof useCardSell>;
  busy: boolean;
  onQuickBuy: (coin: PhoneCoin) => void;
}>) {
  if (!quickBuy && !sell) return null;
  return (
    <span className={clsx(styles.actions, tradeStyles.phoneActions)}>
      {quickBuy ? (
        <QuickBuy form="phone" amount={quickBuy.amount} coin={quickBuy.coin} routed={!quickBuy.enough && quickBuy.routes}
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
      {hasSpark(coin.spark) ? <Sparkline form="image" trend={coin.sparkTrend ?? changeTrend(coin.change)} values={coin.spark} /> : null}
      {coin.hot ? <HotTag form="image" /> : null}
      {coin.presale ? <span className={styles.presale}><PresaleTag allowlisted={coin.presale.allowlisted} /></span> : null}
      <TradeBubble pop={pop} />
    </span>
  );
}

/** What the link says: the figures the card draws, in its order. */
function spokenCard(coin: PhoneCoin): string {
  const parts = [coin.name, coin.symbol];
  if (coin.verified || coin.verifiedCommunity) parts.push("verified");
  // The pill rides the picture, which is hidden whole.
  if (coin.hot) parts.push("hot");
  if (coin.holders != null) parts.push(holdersLabel(coin.holders));
  if (coin.presale) return [...parts, ...saleRaiseWords(coin.presale, coin.progress)].join(", ");
  if (coin.age) parts.push(`${coin.age} old`);
  const lead = leadFigure(coin);
  if (lead) parts.push(`${lead.word} ${lead.text}`);
  if (coin.change) parts.push(`${spokenChange(coin.change)} in ${coin.changePeriod ?? "24 hours"}`);
  if (coin.progress !== null) parts.push(`bonding ${bondingPercent(coin.progress)}%`);
  const traded = coin.activity?.lastTrade ?? shownVolume(coin.activity);
  if (traded) parts.push(traded.label);
  return parts.join(", ");
}
