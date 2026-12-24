"use client";

import clsx from "clsx";
import type { CSSProperties, Ref } from "react";

import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { coinLogoUrl, useCoinImages } from "../../../coin-images.ts";
import { Delta, type Move } from "../../../kit/Delta.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { LiveRollText } from "../../../kit/LiveRollText.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { ringColor, Tile, tileFace } from "../../../kit/Tile.tsx";
import type { BuyModeCoin, BuyModeSide } from "../desktop/buy-mode.ts";
import { buyModeSlots } from "../desktop/buy-mode-slots.ts";
import { BuyModeFace, BuyModePicture, BuyModeWords } from "../desktop/BuyMode.tsx";
import type { TradePop } from "../desktop/coin.ts";
import { StageIcon, type StageIconStage } from "../StageIcon.tsx";
import { TradeBubble, TradeFlash } from "../TradeFlash.tsx";
import { squareFit, type SquareChange, type SquareFit } from "./board-fit.ts";
import styles from "./BoardSquare.module.css";

/** One coin as its square shows it. */
export type BoardCoin = Readonly<{
  symbol: string;
  /** The coin type: it picks our own mark for a coin we draw ourselves. */
  address: string;
  logo: string | null;
  stage: StageIconStage;
  /** How full its curve is, from 0 to 100. */
  progress: number | null;
  /** Its market cap in real dollars, or "Liq" and the money in its curve where nobody knows that. */
  cap: string | null;
  change: Move | null;
  /** Its price over the day, oldest first. */
  line?: readonly number[];
  /** What you hold of it, and how that did. Null when you hold none. */
  own: Readonly<{ value: string; gain: Move | null }> | null;
}>;

export type BoardSquareProps = Readonly<{
  /** Its place on the board, in pixels. */
  w: number;
  h: number;
  coin: BoardCoin;
  /** What a press on it does, and whose trades it shows. */
  trades: BuyModeCoin;
  /** Somebody's trade that just landed. */
  pop?: TradePop | null;
  /** The coin's key for the live feed, which finds the squares on screen by it. */
  stat?: string;
  ref?: Ref<HTMLDivElement>;
}>;

const pixels = ({ pad, gap, picture, symbol, cap, own }: SquareFit) => ({
  "--pad": `${pad}px`, "--between": `${gap}px`, "--picture": `${picture}px`, "--symbol": `${symbol}px`, "--cap": `${cap}px`, "--own": `${own}px`,
}) as CSSProperties;

const fitOf = (w: number, h: number, { symbol, stage, cap, change, own }: BoardCoin) => squareFit(w, h, {
  symbol, cap, change: change?.text ?? null, own: own?.value ?? null, gain: own?.gain?.text ?? null, graduated: stage === "graduated",
});

/**
 * One coin on the board: dark and gray while you do not hold it, in its own colours as soon as you do. The whole
 * square takes presses (`BuyModeFace`); the two buttons in it do the same for the keyboard and a screen reader.
 */
export function BoardSquare({ w, h, coin, trades, pop, stat, ref }: BoardSquareProps) {
  const hydrated = useHydrated();
  const { symbol, address, logo, stage, progress, line, own } = coin;
  const fit = fitOf(w, h, coin);
  return (
    <div className={clsx(styles.square, own && "k-on-art")} data-flat={fit.flat || undefined} data-lined={fit.lined || undefined} data-own={own ? "" : undefined} data-stage={stage} data-stat={stat} ref={ref} style={hydrated ? pixels(fit) : undefined}>
      {own && <Colours address={address} logo={logo} />}
      {fit.lined && hasSpark(line) && <span aria-hidden="true" className={styles.line}><Sparkline form="card-body" trend="flat" values={line} /></span>}
      <span className={styles.inner}>
        {fit.picture > 0 && <span className={clsx(styles.picture, buyModeSlots.picture)}>
          <Tile className={styles.tile} decorative face src={logo} symbol={symbol} toneKey={address} />
          <BuyModePicture coin={trades} />
        </span>}
        <Words coin={coin} fit={fit} trades={trades} />
      </span>
      <Rim progress={progress} />
      <TradeFlash pop={pop} />
      <TradeBubble className={styles.pop} pop={pop} />
      <TradeButton side={trades.buy} symbol={symbol} word="Buy" />
      <TradeButton side={trades.sell} symbol={symbol} word="Sell" />
      <BuyModeFace coin={trades} />
    </div>
  );
}

/** The coin's picture as one pixel, as bright as any other: its own color. Nobody reads that pixel, so any host will do. */
function colourOf(canvas: HTMLCanvasElement | null, src: string) {
  const pen = canvas?.getContext("2d");
  if (!pen) return;
  const image = new Image();
  image.referrerPolicy = "no-referrer";
  image.onload = () => {
    pen.imageSmoothingQuality = "high";
    // A see-through picture counts as much as a full one.
    for (let layer = 0; layer < 8; layer++) pen.drawImage(image, 0, 0, 1, 1);
    pen.globalCompositeOperation = "luminosity";
    pen.fillStyle = "gray";
    pen.fillRect(0, 0, 1, 1);
  };
  image.src = src;
}

function Colours({ address, logo }: Readonly<{ address: string; logo: string | null }>) {
  const url = coinLogoUrl(logo, address, useCoinImages().failed);
  const art = tileFace(address);
  return (
    <span aria-hidden="true" className={clsx(styles.colours, art.className)} data-face={art["data-face"]}>
      {url && <canvas className={styles.colour} height={1} key={url} ref={(canvas) => colourOf(canvas, url)} width={1} />}
    </span>
  );
}

/** Its name, what it is worth, and what is yours of it. While you trade it, a square with the room says so in their place. */
function Words({ coin: { symbol, cap, change, own }, fit, trades }: Readonly<{ coin: BoardCoin; fit: SquareFit; trades: BuyModeCoin }>) {
  return (
    <span className={clsx(styles.words, fit.says && buyModeSlots.lines)}>
      <b className={styles.symbol}>{fit.marked && <StageIcon className={styles.mark} stage="graduated" />}<span dir="auto">{symbol}</span></b>
      {cap !== null && fit.showsCap && <span className={styles.cap}><LiveRollText text={cap} /><Change fit={fit.change} move={change} /></span>}
      {own && <span className={styles.own}><LiveRollText text={own.value} /><Change fit={fit.gain} move={own.gain} /></span>}
      {fit.says && <BuyModeWords coin={trades} />}
    </span>
  );
}

function Change({ move, fit }: Readonly<{ move: Move | null; fit: SquareChange }>) {
  if (!move || fit === "none" || (fit === "arrow" && move.dir === "flat")) return null;
  return <Delta className={fit === "arrow" ? styles.arrow : styles.change} dir={move.dir} num text={move.text} />;
}

/** The edge of the square says how far the coin is: it fills up to graduation, and is gold after it. */
function Rim({ progress }: Readonly<{ progress: number | null }>) {
  const ring = progress === null ? null : ringColor(progress);
  return (
    <svg aria-hidden="true" className={styles.rim}>
      <rect className={styles.track} height="100%" width="100%" />
      {ring && progress! > 1 ? <rect className={clsx(styles.fill, ring.className)} data-ring={ring["data-ring"]} height="100%" pathLength={100} strokeDasharray={`${progress!.toFixed(1)} 101`} width="100%" /> : null}
    </svg>
  );
}

function TradeButton({ side, symbol, word }: Readonly<{ side: BuyModeSide; symbol: string; word: string }>) {
  const amount = side.steps[0] ?? word;
  return (
    <KitButton aria-disabled={side.blocked !== undefined || undefined} aria-label={side.blocked === undefined ? `${amount}, ${symbol}` : `${word} ${symbol}: ${side.blocked}`} className={styles.trade} onClick={() => side.send(0)} size="xs" variant="ink">
      {side.blocked ?? amount}
    </KitButton>
  );
}
