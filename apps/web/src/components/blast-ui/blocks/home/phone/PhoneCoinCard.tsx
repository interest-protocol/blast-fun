"use client";

import { TradeBubble, TradeFlash } from "../TradeFlash.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { CoinPostQuantumLink } from "../../../CoinPostQuantumLink.tsx";

import { Button } from "@base-ui/react/button";
import { IntentLink as Link } from "../../../NavigationLink.tsx";
import { useEffect, useRef, useState, type RefObject } from "react";

import { coinLogoUrl, settledImage, useCoinImages } from "../../../coin-images.ts";
import { PAY_COIN_ICON } from "../../../kit/icons-coin.tsx";
import { useQuickBuyWait } from "../../../kit/quick-buy-wallet.ts";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { HotTag, VerifiedMark } from "../../../kit/Tag.tsx";
import { bondingPercent, tileTone } from "../../../kit/Tile.tsx";
import { CardBonding, CardHeadline } from "../CardFigures.tsx";
import { changeTrend } from "../card-figures.ts";
import { missingChange, missingMarketCap, tradeDescription, type TradePop } from "../desktop/coin.ts";
import { useCardSell, type QuickSellControl } from "../portfolio/PortfolioSell.tsx";
import { quickBuyLabel, spokenChange, useBefore, type PhoneCoin, type PhoneQuickBuy } from "./coin.ts";
import styles from "./PhoneCoinCard.module.css";

/** How long a bought card wobbles: the board's `hm-shake` runs 600 ms. */
const SHAKE_MS = 650;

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
  /** Counts the user's own finished buys of this coin; each new count wobbles the card once. */
  bought?: number;
  /** A card that came in with "load more": its place in that batch (0 to 6) staggers its fade-in. */
  enter?: number;
}>;

/**
 * Launches' picture grid is a discovery surface: square artwork, name and age,
 * market cap and change, and bonding progress while a curve is filling.
 */
export function PhoneCoinCard({ coin, quickBuy, onQuickBuy, quickSell, pinned = false, busy = false, pop, bought = 0, enter }: PhoneCoinCardProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const sellAction = useCardSell(coin.name, quickSell, pinned);
  const before = useBefore(coin);
  useShake(wrap, bought);
  const explained = !coin.marketCap || !coin.change;
  // The outside lines enter with the card only if they were there from the start; lines that move
  // out later (a reading went missing) just appear.
  const [explainedAtEntry] = useState(explained);
  const headline = <CardHeadline before={before} change={coin.change} explain={explained} marketCap={coin.marketCap} missing={missingMarketCap(coin)} missingChange={missingChange(coin)} period={coin.changePeriod} tick={coin.tick ?? 0} />;
  return (
    <div className={clsx("lg-cw", styles.card)} ref={wrap}>
      <TradeFlash pop={pop} />
      <Link aria-description={tradeDescription(pop)} className={clsx(kitSlots.phoneCard, enter === undefined ? "" : clsx(kitSlots.enter, styles.enter))} data-enter={enter} href={coin.href}>
        <CardPicture coin={coin} pop={pop} />
        {coin.progress === null ? null : <CardBonding progress={coin.progress} />}
        <span className={clsx("lg-nm k-name", styles.identity)}>
          <span>{coin.name}</span>
          {coin.verified ? <VerifiedMark /> : null}
          {/* The pill itself rides the picture, which is hidden whole; this is what speaks it. */}
          {coin.hot ? <span className="vh">, hot</span> : null}
          {coin.age ? <span aria-hidden="true" className={clsx("num", styles.age)}>{coin.age}</span> : null}
        </span>
        {explained ? null : headline}
        <span className="vh">{spokenCard(coin)}</span>
      </Link>
      {/* A missing reading opens its reason on a tap, so its lines sit outside the link (no button in a
          link); the link still covers the whole card (PhoneCoinCard.module.css) and they enter with it. */}
      {explained ? <div className={clsx(styles.explained, enter === undefined || !explainedAtEntry ? "" : clsx("k-new", styles.enter))} data-enter={explainedAtEntry ? enter : undefined}>{headline}</div> : null}
      {coin.postQuantum ? <CoinPostQuantumLink artwork coinName={coin.name} digest={coin.postQuantum} /> : null}
      <CardActions busy={busy} coin={coin} quickBuy={quickBuy} sell={sellAction} onQuickBuy={onQuickBuy} />
    </div>
  );
}

/** Quick buy and (for a holder) Sell over the picture's corner, outside the link. */
function CardActions({ coin, quickBuy, sell, busy, onQuickBuy }: Readonly<{
  coin: PhoneCoin;
  quickBuy: PhoneQuickBuy | null;
  sell: ReturnType<typeof useCardSell>;
  busy: boolean;
  onQuickBuy: (coin: PhoneCoin) => void;
}>) {
  // While the signing wallet loads, the action explains the wait without sending a buy.
  const wait = useQuickBuyWait(quickBuy?.signs ?? false);
  if (!quickBuy && !sell) return null;
  const warm = wait || busy ? undefined : quickBuy?.onIntent;
  const buyLabel = quickBuy ? quickBuyLabel(quickBuy, coin.name) : undefined;
  const [whole, fraction] = quickBuy?.amount.split(".") ?? [];
  return (
    <span className={styles.actions}>
      {quickBuy ? (
        <Button onFocus={warm} onPointerEnter={warm} aria-busy={busy} aria-describedby={wait?.id} aria-label={buyLabel} className={clsx("lg-qb", styles.buy)}
          data-unavailable={wait !== null || !quickBuy.enough || undefined}
          onClick={() => {
            if (!busy) onQuickBuy(coin);
          }} title={wait?.text ?? buyLabel}>
          <span>
            <span className={styles.amount}>
              Buy {whole}{fraction ? <><wbr />.{fraction}</> : null}{"\u00a0"}
              {quickBuy.coin === "SUI" ? (
                // The shared Sui mark has a fixed paint size. The button already names the currency.
                // eslint-disable-next-line @next/next/no-img-element
                <img alt="" className={styles.payIcon} height={12} src={PAY_COIN_ICON.SUI} width={12} />
              ) : quickBuy.coin}
            </span>
          </span>
        </Button>
      ) : null}
      {sell ? <span className={styles.sell}>{sell}</span> : null}
    </span>
  );
}

/** The artwork, its price line, the HOT pill and the trade pop. */
function CardPicture({ coin, pop }: Readonly<{ coin: PhoneCoin; pop?: TradePop | null }>) {
  const images = useCoinImages();
  const logo = coinLogoUrl(coin.logo, coin.key, images.failed);
  return (
    <span aria-hidden="true" className={clsx("lg-img", styles.img)} data-tone={coin.tone ?? tileTone(coin.key)}>
      {logo ? (
        // Public metadata can use any HTTPS host; the picture's ratio reserves the size.
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" className={styles.logo} data-coin-img="" decoding="async" key={logo} referrerPolicy="no-referrer" src={logo}
          onError={() => images.fail(logo)} onLoad={({ currentTarget }) => { currentTarget.dataset.ready = ""; }}
          ref={(image) => settledImage(image, logo, images.fail)} />
      ) : <span className="lg-l">{[...coin.symbol][0] ?? ""}</span>}
      {hasSpark(coin.spark) ? <Sparkline form="image" trend={changeTrend(coin.change)} values={coin.spark} /> : null}
      {coin.hot ? <HotTag form="image" /> : null}
      <TradeBubble pop={pop} />
    </span>
  );
}

/** What the link says after the name: the figures the card draws, in its order. */
function spokenCard(coin: PhoneCoin): string {
  const parts = [coin.symbol];
  if (coin.age) parts.push(`${coin.age} old`);
  if (coin.marketCap) parts.push(`market cap ${coin.marketCap}`);
  if (coin.change) parts.push(`${spokenChange(coin.change)} in ${coin.changePeriod ?? "24 hours"}`);
  if (coin.progress !== null) parts.push(`bonding ${bondingPercent(coin.progress)}%`);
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
