"use client";

/*
 * The Swap window: what opens and closes it, around the one swap session (`SwapSession.tsx`).
 */
import { useCallback, useEffect, useState } from "react";

import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { loadForPress } from "#web/components/blast-ui/load-for-press.ts";
import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";

import type { WalletCoinView } from "../../coins/coin-model.ts";
import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import { cashTradeCoin, withRecent, type SwapMarket, type SwapOpen } from "./swap-dialog-model.ts";
import { swapToBuy } from "./swap-to-buy.ts";
import { warmAggregator } from "./swap-aggregator-code.ts";
import { swapWindow } from "./swap-window.ts";
import type { SwapTradeEnd } from "./use-swap-trading.ts";

/**
 * The press the window is on its way for. The shell and Home each have a host, and with no window on screen yet both can
 * be pressed: the last press gets the window and the one before it is closed.
 */
let waiting: (() => void) | null = null;

type SwapOpener = SwapOpen & Readonly<{ fromShortcut?: boolean }>;
type SwapRequest = SwapOpener & Readonly<{ id: number }>;
export type SwapHostProps = Readonly<{
  request: SwapRequest | null;
  onClose: () => void;
  /** Reads the eligible board rows with live figures, for the picker and the bought coin's price, while the dialog is open. */
  markets?: () => readonly SwapMarket[];
  trendingLimit?: number;
  desktopQuickPicks?: boolean;
  /** A trade filled: the screen's celebration. */
  onTraded?: (end: SwapTradeEnd) => void;
}>;

/**
 * Opens the Swap dialog: `open()` (Swap), `open({ to })` (buy that coin), `open({ from })` (sell it).
 * Signed out, it runs the shell's sign-in unless this entry point already offers a guest preview.
 */
export function useSwap({ guestPreview = false }: Readonly<{ guestPreview?: boolean }> = {}) {
  const viewer = useSocialViewer();
  const signIn = useOpenSignIn();
  const [request, setRequest] = useState<SwapRequest | null>(null);
  const open = useCallback((what: SwapOpener = {}) => {
    // A session still being restored is no guest: the window opens at once and says so itself.
    if (!viewer.signedIn && !viewer.sessionPending && !guestPreview) {
      signIn();
      return;
    }
    setRequest({ ...what, id: Date.now() });
  }, [viewer.signedIn, viewer.sessionPending, guestPreview, signIn]);
  const onClose = useCallback(() => setRequest(null), []);
  return { open, host: { request, onClose } } as const;
}

/** Swap for the whole shell: the rail and the phone's tab, a cash row in the portfolio (from that coin), and the Swap key over the open portfolio. */
export function useSwapActions(open: (what?: SwapOpener) => void) {
  useShellAction("openHomeSwap", (coinType) => open(coinType ? { from: cashTradeCoin(coinType) } : {}));
  useShellAction("openSwapBuy", (action) => open(swapToBuy(action)));
  useShellAction("openSwapByKey", () => open({ fromShortcut: true }));
}

export function SwapHost({ request, onClose, markets, trendingLimit = HOME_PAGE_DEFAULT, desktopQuickPicks = false, onTraded }: SwapHostProps) {
  // The last request stays drawn while the dialog closes; a new one starts afresh.
  const [shown, setShown] = useState(request);
  if (request !== null && request !== shown) setShown(request);
  const [recent, setRecent] = useState<readonly WalletCoinView[]>([]);
  const toast = useToast();
  const { code } = swapWindow.useCode();
  const ready = code !== null;
  // Closed before it was ever drawn: nothing is left to close.
  if (request === null && shown !== null && !ready) setShown(null);
  useEffect(() => idleCode(swapWindow.load), []);
  useEffect(() => idleCode(warmAggregator), []);
  useEffect(() => {
    if (request === null || ready) return;
    waiting?.();
    waiting = onClose;
    let left = false;
    void loadForPress(toast, "Swap", swapWindow.load).then((here) => { if (!here && !left) onClose(); });
    return () => {
      left = true;
      if (waiting === onClose) waiting = null;
    };
  }, [request, ready, onClose, toast]);
  if (shown === null || !code) return null;
  const { SwapDialog, SwapSession } = code;
  return (
    <SwapSession key={shown.id} active={request !== null} desktopQuickPicks={desktopQuickPicks} markets={markets} onClose={onClose} onRecent={(coin) => setRecent((list) => withRecent(list, coin))} onTraded={onTraded} recent={recent} request={shown} trendingLimit={trendingLimit}>
      {(steps) => <SwapDialog {...steps} onOpenChange={(open) => { if (!open) onClose(); }} open={request !== null} selectAmountOnOpen={shown.fromShortcut && steps.view.get.coin === null} />}
    </SwapSession>
  );
}
