"use client";

import clsx from "clsx";
import { use, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import { ownTradeOf, ownTrades, TRADE_COIN, useBoughtAt, useOwnTrade, type OwnTrade } from "#web/components/blast-feel/trade-show.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { BoltIcon } from "../../../Icons.tsx";
import { PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { useShellPrefs } from "../../../use-shell-prefs.ts";
import { usePaidCoin } from "../PaidMark.tsx";
import { boughtCoin, BUY_MODE_COIN, failedTradeView, ownTradeView, pressedCoin, tradeWords, type BuyModeCoin, type BuyModeView } from "./buy-mode.ts";
import { BuyModeFaces, type BuyModeRegister } from "./buy-mode-faces.ts";
import styles from "./BuyMode.module.css";

/**
 * Makes the coin it stands in one button for the mouse. Copy and the links keep their own job, and so does
 * the keyboard. It draws nothing until a press, and it moves nothing.
 */
export function BuyModeFace({ coin }: Readonly<{ coin: BuyModeCoin | undefined }>) {
  const register = use(BuyModeFaces);
  const paid = usePaidCoin(coin?.key ?? "");
  // Another coin starts clean. So does this one the moment its Boosted mark comes or goes: a press meant for the mark must not land on the coin.
  return coin && register ? <Face coin={coin} key={`${coin.key},${paid}`} register={register} /> : null;
}

/** A scroll carries a coin along: its place in the page stays the same. */
function standsAt(root: Element): Readonly<{ left: number; top: number }> {
  let { left, top } = root.getBoundingClientRect();
  for (let node = root.parentElement; node; node = node.parentElement) {
    left += node.scrollLeft;
    top += node.scrollTop;
  }
  return { left, top };
}

type Look = Readonly<{ is: "hold" | "wait" | "done" | "note" | "failed"; side?: "buy" | "sell"; step?: number; covers?: NonNullable<BuyModeView> }>;

/** The press comes first, then the trade. Only what must be read covers the coin: a trade on its way leaves the figures in sight. */
function lookOf(says: BuyModeView, trade: OwnTrade | undefined): Look | null {
  if (says) return "note" in says ? { is: "note", covers: says } : { is: "hold", side: says.side, step: says.step, covers: says };
  if (!trade) return null;
  const { side, end } = trade;
  if (end && end !== "confirmed") return { is: "failed", side, covers: failedTradeView(trade) };
  return { is: end ? "done" : "wait", side };
}

function Face({ coin: read, register }: Readonly<{ coin: BuyModeCoin; register: BuyModeRegister }>) {
  const element = useRef<HTMLSpanElement>(null);
  const [says, setSays] = useState<BuyModeView>(null);
  const { wallet, coinType } = read;
  const setting = `${read.setting.buy},${read.setting.sell}`;
  const trade = useOwnTrade(wallet, coinType);
  const coin = boughtCoin(read, useBoughtAt(wallet, coinType));
  const { held } = coin;
  const latest = useRef(coin);
  const setAt = useRef(Number.POSITIVE_INFINITY);
  const look = lookOf(says, trade);
  useLayoutEffect(() => {
    latest.current = coin;
  });
  useLayoutEffect(() => {
    setAt.current = Number.POSITIVE_INFINITY;
    // The second frame begins once the first one was painted.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => { setAt.current = performance.now(); });
    });
    return () => cancelAnimationFrame(frame);
  }, [setting]);
  useLayoutEffect(() => {
    const root = element.current?.parentElement;
    if (!root) return;
    const now = () => pressedCoin(latest.current, ownTradeOf(ownTrades.getState(), latest.current.wallet, latest.current.coinType));
    const remove = register(root, { coin: now, box: () => standsAt(root), setAt: () => setAt.current, show: setSays });
    return () => {
      remove();
      for (const name of [BUY_MODE_COIN, TRADE_COIN, "data-held", "data-own-trade"]) root.removeAttribute(name);
    };
  }, [register]);
  const marks = { [BUY_MODE_COIN]: coin.buy.blocked ? "" : "buys", [TRADE_COIN]: coinType, "data-held": held === false ? "no" : null, "data-own-trade": trade && tradeIs(trade) };
  // The coin around it is not this component's to draw, and its picture and name follow these.
  useLayoutEffect(() => {
    const root = element.current?.parentElement;
    for (const [name, value] of Object.entries(marks)) {
      if (value == null) root?.removeAttribute(name);
      else root?.setAttribute(name, value);
    }
  });
  // What the words cover cannot be pressed, with the keyboard either.
  const covered = look?.covers !== undefined;
  useLayoutEffect(() => {
    if (!covered) return;
    const under = [...element.current?.parentElement?.children ?? []].filter((node) => node !== element.current && !node.hasAttribute("inert"));
    for (const node of under) node.setAttribute("inert", "");
    return () => {
      for (const node of under) node.removeAttribute("inert");
    };
  }, [covered]);
  return <span aria-hidden="true" className={styles.face} data-buy-mode-face="" data-is={look?.is} data-side={look?.side} data-step={look?.step} ref={element}>
    <i className={styles.halo} />
    <i className={styles.cover} />
    <i className={styles.fill} />
    <i className={styles.ring} />
    {look?.is === "wait" && <TradeLight />}
    {look?.covers && <Say coin={coin} held={held} view={look.covers} />}
  </span>;
}

/** Which way a hold takes the colour of the picture: a coin nobody holds yet gets it, a coin being sold loses it. */
function grayOf(view: NonNullable<BuyModeView>, held: boolean | null): "leaves" | "comes" | undefined {
  if ("note" in view) return undefined;
  if (view.side === "sell") return "comes";
  return held === false ? "leaves" : undefined;
}

/** Whatever covers the coin shows its picture, so it is clear which coin it is about. */
function Say({ coin, held, view }: Readonly<{ coin: BuyModeCoin; held: boolean | null; view: NonNullable<BuyModeView> }>) {
  const hydrated = useHydrated();
  const picture = <span className={styles.big} data-gray={grayOf(view, held)}><Tile className={styles.tile} decorative face src={coin.logo} symbol={coin.symbol} toneKey={coin.key} /></span>;
  if ("note" in view) return <span className={styles.say}>{picture}<span className={styles.note}>{view.note}</span></span>;
  // The mark of the pay coin takes the room of two letters.
  return <span className={styles.say} style={hydrated ? { "--letters": view.text.length } as CSSProperties : undefined}>{picture}<Words view={view} /></span>;
}

function Words({ view }: Readonly<{ view: Exclude<BuyModeView, null | { note: string }> }>) {
  const { verb, pay, figure } = tradeWords(view);
  return <>
    <b>{verb}</b>
    {pay && <PayLogo coin={pay} />}
    {figure && <b>{figure}</b>}
  </>;
}

/** The pay coin's own mark on a small dark disc, which keeps it clear on every colour. */
export function PayLogo({ coin, className }: Readonly<{ coin: PayCoin; className?: string }>) {
  // eslint-disable-next-line @next/next/no-img-element -- a local static icon at a fixed size
  return <span className={clsx(styles.logo, className)}><img alt="" height={16} src={PAY_COIN_ICON[coin]} width={16} /></span>;
}

/** A trade on its way: a light runs round the edge of what it stands in, corners included, in the `--tone` and the `--rd-edge` corner around it. A coin has one. */
export function TradeLight() {
  return <svg className={styles.light}>{["edge", "tail", "body", "head"].map((part) => <rect key={part} pathLength={100} />)}</svg>;
}

/** A trade on its way, or just done, as the parts of a coin show it; null when they show nothing. */
function tradeIs({ end }: OwnTrade): "wait" | "done" | null {
  if (!end) return "wait";
  return end === "confirmed" ? "done" : null;
}

type TradeOf = Readonly<{ coin: Pick<BuyModeCoin, "wallet" | "coinType"> | undefined }>;

function useShownTrade(coin: TradeOf["coin"]) {
  const trade = useOwnTrade(coin?.wallet ?? "", coin?.coinType ?? "");
  const is = trade && tradeIs(trade);
  return coin && trade && is ? { trade, is } : null;
}

/** On the coin's picture (`buyModeSlots.picture`) once its trade is done: a bought coin jumps, and a sold one gets the coin it was paid in. */
export function BuyModePicture({ coin }: TradeOf) {
  const shown = useShownTrade(coin);
  if (shown?.is !== "done") return null;
  const { id, side, into } = shown.trade;
  return <span aria-hidden="true" className={styles.over} data-side={side} key={id}>
    <i className={styles.wave} />
    {side === "buy" && <span className={styles.bolts}>{Array.from({ length: 6 }, (_, at) => <BoltIcon key={at} />)}</span>}
    {side === "sell" && (into === "SUI" || into === "USDC") && <PayLogo className={styles.paid} coin={into} />}
  </span>;
}

/** The last thing in the coin's lines (`buyModeSlots.lines`): "Buying 2 SUI" in the place of everything under its name. */
export function BuyModeWords({ coin }: TradeOf) {
  const shown = useShownTrade(coin);
  const { amountsHidden } = useShellPrefs();
  const view = shown && ownTradeView(shown.trade, amountsHidden);
  if (!view || "note" in view) return null;
  return <span aria-hidden="true" className={styles.words} data-is={shown.is} data-side={view.side}><Words view={view} /></span>;
}
