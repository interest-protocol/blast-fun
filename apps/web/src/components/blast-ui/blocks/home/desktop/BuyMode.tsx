"use client";

import { use, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useStore, type StoreApi } from "zustand";

import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { BoltIcon } from "../../../Icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { useIsMac } from "../../../platform.ts";
import { usePaidCoin } from "../PaidMark.tsx";
import { BUY_MODE_COIN, type BuyModeCoin, type BuyModeNews, type BuyModeView } from "./buy-mode.ts";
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

function Face({ coin, register }: Readonly<{ coin: BuyModeCoin; register: BuyModeRegister }>) {
  const element = useRef<HTMLSpanElement>(null);
  const latest = useRef(coin);
  const [view, setView] = useState<BuyModeView>(null);
  useLayoutEffect(() => {
    latest.current = coin;
  }, [coin]);
  useLayoutEffect(() => {
    const root = element.current?.parentElement;
    if (!root) return;
    const remove = register(root, { coin: () => latest.current, box: () => standsAt(root), show: setView });
    return () => {
      remove();
      root.removeAttribute(BUY_MODE_COIN);
    };
  }, [register]);
  const buys = !coin.buy.blocked;
  useLayoutEffect(() => element.current?.parentElement?.setAttribute(BUY_MODE_COIN, buys ? "buys" : ""), [buys]);
  // What a trade or a note covers cannot be pressed, with the keyboard either.
  const covered = view !== null;
  useLayoutEffect(() => {
    if (!covered) return;
    const under = [...element.current?.parentElement?.children ?? []].filter((node) => node !== element.current && !node.hasAttribute("inert"));
    for (const node of under) node.setAttribute("inert", "");
    return () => {
      for (const node of under) node.removeAttribute("inert");
    };
  }, [covered]);
  return <span aria-hidden="true" className={styles.face} data-buy-mode-face="" ref={element}>
    <FaceText symbol={coin.symbol} view={view} />
  </span>;
}

/** Whatever covers the coin names it. */
function FaceText({ symbol, view }: Readonly<{ symbol: string; view: BuyModeView }>) {
  const hydrated = useHydrated();
  if (!view) return null;
  if ("note" in view) return <span className={styles.shown}>
    <span className={styles.note}>{view.note}</span>
    <span className={styles.steps}><b>{symbol}</b></span>
  </span>;
  return <span className={styles.shown} data-sent={view.sent || undefined} data-side={view.side}>
    <span className={styles.amount} style={hydrated ? { "--letters": view.text.length } as CSSProperties : undefined}>{view.text}</span>
    <span className={styles.steps}>
      <b>{coinLine(symbol, view.into)}</b>
      {view.steps > 1 && Array.from({ length: view.steps }, (_, at) => <i data-on={at <= view.step || undefined} key={at} />)}
    </span>
  </span>;
}

function coinLine(symbol: string, into?: string): string {
  return into ? `${symbol} for ${into}` : symbol;
}

/** What a coin says, in one line: "Sell 50% · CAT for SUI". */
function newsLine({ symbol, view }: NonNullable<BuyModeNews>): string {
  if (!("note" in view)) return `${view.text} · ${coinLine(symbol, view.into)}`;
  return view.note.endsWith(symbol) ? view.note : `${view.note} · ${symbol}`;
}

/** Says the mode is on and how to leave it: a pink frame around the window and a bar above the dock, which also repeats the trade being held. */
export function BuyModeBar({ on, news, amount, coin, onExit }: Readonly<{ on: boolean; news: StoreApi<BuyModeNews>; amount: string; coin: string; onExit: () => void }>) {
  const mac = useIsMac();
  // On the page itself, for the toasts: Firefox 111 to 120 has no `:has()`.
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute("data-buy-mode", on);
    return () => document.documentElement.removeAttribute("data-buy-mode");
  }, [on]);
  if (!on) return null;
  return <>
    <div aria-hidden="true" className={styles.glow} />
    <div aria-hidden="true" className={styles.frame} />
    <div className={styles.place}>
      <div aria-label="Blast mode" className={styles.bar} role="group">
        <strong className={styles.name}><BoltIcon />Blast mode</strong>
        <BarText news={news}>
          <span><b>Click</b> buys {amount ? `${amount} ${coin}` : "your preset"}</span>
          <span>{mac ? <><b>Two fingers</b> or <b>Control + click</b></> : <b>Right click</b>} sells 25%</span>
          <span className={styles.more}><b>Hold</b> for more</span>
        </BarText>
        <KitButton aria-keyshortcuts="Escape" hotkey="Esc" onClick={onExit} size="sm" variant="primary">Exit</KitButton>
      </div>
    </div>
  </>;
}

/** The hints keep their room while the news stands over them, so Exit never moves. */
function BarText({ news, children }: Readonly<{ news: StoreApi<BuyModeNews>; children: ReactNode }>) {
  const now = useStore(news);
  return <span className={styles.says}>
    <span className={styles.hints} data-covered={now ? "" : undefined}>{children}</span>
    <span className={styles.news} role="status">{now && newsLine(now)}</span>
  </span>;
}
