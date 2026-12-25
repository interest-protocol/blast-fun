"use client";

import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { useToast, type ToastCoin } from "#web/components/blast-ui/Toasts.tsx";
import { useHasMouse } from "#web/components/ui-libraries/browser-prefs.ts";

import { WindowThesisWriter } from "./ThesisWriter.tsx";
import { closeThesisWindow, pickThesisCoin, thesisWindow, useThesisDraft } from "./thesis-window.ts";
import { useThesisTurn, useViewerScope } from "./use-theses.ts";
import styles from "./ThesisWindow.module.css";

/**
 * A coin's thesis box in a window, opened by "Add thesis": on a buy, or on Home's Theses tab, where its first step picks
 * a coin the viewer holds. The app holds it, not the buy's message or the tab.
 */
export function ThesisWindow() {
  const viewer = useViewerScope();
  const { open, coin, Picker, viewer: writer } = useStore(thesisWindow);
  const toast = useToast();
  const hasMouse = useHasMouse();
  const step = useRef<HTMLDivElement>(null);
  const { text } = useThesisDraft(coin?.coinType ?? "");
  const theirs = writer === viewer;
  const turnOver = useThesisTurn(open)?.open === false;
  // Whoever signs in next has not opened it, and neither has the writer once they are back. Once their thesis is out,
  // from the coin's page too, there is nothing left to post here.
  useEffect(() => { if (!theirs || turnOver) closeThesisWindow(); }, [theirs, turnOver]);
  if (!theirs || !(coin || Picker)) return null;

  /** The step's field. On a touch screen the keyboard waits for a tap on it. */
  const field = () => hasMouse ? step.current?.querySelector<HTMLElement>("input, textarea") : null;

  function go(next: ToastCoin | null) {
    flushSync(() => pickThesisCoin(next));
    // The control just pressed left with its step. At once: a moment later the window itself takes the focus it lost.
    field()?.focus();
  }

  function posted() {
    closeThesisWindow();
    toast("Your thesis is posted");
  }

  return (
    // A press beside it is easily a slip, and nothing on the page leads back: it does not take words away.
    <KitWindow disablePointerDismissal={text.trim() !== ""} open={open} onOpenChange={(next) => { if (!next) closeThesisWindow(); }}>
      <KitWindowPopup initialFocus={() => field() ?? true} onBack={coin && Picker ? () => go(null) : undefined} onTop wide title={coin ? <Title coin={coin} /> : "Pick a coin you hold"}>
        <div ref={step}>
          {coin ? <WindowThesisWriter bought={!Picker} coinType={coin.coinType} key={coin.coinType} onPosted={posted} symbol={coin.symbol} />
            : Picker && <Picker onPick={go} />}
        </div>
      </KitWindowPopup>
    </KitWindow>
  );
}

function Title({ coin }: Readonly<{ coin: ToastCoin }>) {
  return (
    <span className={styles.title}>Your thesis on <span className={styles.coin}>
      <CoinMark coin={{ key: coin.coinType, coinType: coin.coinType, symbol: coin.symbol, iconUrl: coin.iconUrl ?? null }} size={22} /> {coin.symbol}
    </span></span>
  );
}
