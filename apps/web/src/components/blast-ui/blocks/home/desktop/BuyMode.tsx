"use client";

import { createContext, use, useLayoutEffect, useRef, useState } from "react";

import { BoltIcon } from "../../../Icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import type { BuyModeCoin, BuyModeFaceHandle, BuyModeView } from "./buy-mode.ts";
import styles from "./BuyMode.module.css";

/** Adds a coin's face to the press controller while the mode is on; null while it is off. */
export type BuyModeRegister = (element: Element, face: BuyModeFaceHandle) => () => void;
export const BuyModeFaces = createContext<BuyModeRegister | null>(null);

/**
 * The whole coin as one button, over everything the coin draws, so no link, copy or Sell under the mouse can
 * take a press meant to buy. It moves nothing, and the keyboard still reaches the coin's own controls.
 */
export function BuyModeFace({ coin }: Readonly<{ coin: BuyModeCoin | undefined }>) {
  const register = use(BuyModeFaces);
  return coin && register ? <Face coin={coin} register={register} /> : null;
}

function Face({ coin, register }: Readonly<{ coin: BuyModeCoin; register: BuyModeRegister }>) {
  const element = useRef<HTMLSpanElement>(null);
  const latest = useRef(coin);
  const [view, setView] = useState<BuyModeView>(null);
  useLayoutEffect(() => {
    latest.current = coin;
  }, [coin]);
  useLayoutEffect(() => element.current ? register(element.current, { coin: () => latest.current, show: setView }) : undefined, [register]);
  return <span aria-hidden="true" className={styles.face} data-buy-mode-face="" data-cursor={coin.buy.blocked ? undefined : "buy"} ref={element}>
    <FaceText symbol={coin.symbol} view={view} />
  </span>;
}

/** The face with nothing on it is clear: the coin reads as it always does. A trade covers it, so it names the coin. */
function FaceText({ symbol, view }: Readonly<{ symbol: string; view: BuyModeView }>) {
  if (!view) return null;
  if ("note" in view) return <span className={styles.shown}><span className={styles.note}>{view.note}</span></span>;
  return <span className={styles.shown} data-sent={view.sent || undefined} data-side={view.side}>
    <span className={styles.amount}>{view.text}</span>
    <span className={styles.steps}>
      <b>{symbol}</b>
      {view.steps > 1 && Array.from({ length: view.steps }, (_, at) => <i data-on={at <= view.step || undefined} key={at} />)}
    </span>
  </span>;
}

/** Says the mode is on and how to leave it: a pink frame around the window and a bar above the dock. */
export function BuyModeBar({ amount, coin, onExit }: Readonly<{ amount: string; coin: string; onExit: () => void }>) {
  return <>
    <div aria-hidden="true" className={styles.frame} />
    <div aria-label="Buy mode" className={styles.bar} role="group">
      <strong className={styles.name}><BoltIcon />Buy mode</strong>
      <span><b>Click</b> buys {amount ? `${amount} ${coin}` : "your preset"}</span>
      <span><b>Right click</b> sells 25%</span>
      <span className={styles.more}><b>Hold</b> for more</span>
      <KitButton aria-keyshortcuts="Escape" hotkey="Esc" onClick={onExit} size="sm" variant="primary">Exit</KitButton>
    </div>
  </>;
}
