"use client";

import { useEffect, useRef } from "react";
import { useStore } from "zustand";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useHasMouse } from "#web/components/ui-libraries/browser-prefs.ts";

import { BoughtThesisWriter } from "./ThesisWriter.tsx";
import { closeThesisWindow, thesisWindow } from "./thesis-window.ts";
import { useViewerScope } from "./use-theses.ts";
import styles from "./ThesisWindow.module.css";

/** The coin's thesis box in a window, opened by "Add thesis" on a buy. The page holds it, not the buy's message. */
export function ThesisWindow() {
  const viewer = useViewerScope();
  const { open, coin, viewer: writer } = useStore(thesisWindow);
  const toast = useToast();
  const hasMouse = useHasMouse();
  const field = useRef<HTMLTextAreaElement>(null);
  const theirs = writer === viewer;
  // Whoever signs in next has not opened it, and neither has the writer once they are back.
  useEffect(() => { if (!theirs) closeThesisWindow(); }, [theirs]);
  if (coin === null || !theirs) return null;

  function posted() {
    // Another coin's window may stand here by now.
    if (thesisWindow.getState().coin?.coinType === coin?.coinType) closeThesisWindow();
    toast("Your thesis is posted");
  }

  return (
    <KitWindow open={open} onOpenChange={(next) => { if (!next) closeThesisWindow(); }}>
      {/* On a touch screen the keyboard waits for a tap on the words. */}
      <KitWindowPopup initialFocus={() => hasMouse ? field.current : true} onTop wide title={<span className={styles.title}>Your thesis on <span className={styles.coin}>
        <CoinMark coin={{ key: coin.coinType, coinType: coin.coinType, symbol: coin.symbol, iconUrl: coin.iconUrl ?? null }} size={22} /> {coin.symbol}
      </span></span>}>
        <BoughtThesisWriter coinType={coin.coinType} fieldRef={field} key={coin.coinType} onPosted={posted} symbol={coin.symbol} />
      </KitWindowPopup>
    </KitWindow>
  );
}
