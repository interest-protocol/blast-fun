"use client";

/*
 * The Swap window: what opens and closes it, around the one swap session (`SwapSession.tsx`).
 */
import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from "react";

import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import { SwapDialog, type SwapDialogProps, type SwapSteps } from "#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx";
import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";

import type { WalletCoinView } from "../../coins/coin-model.ts";
import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import { Hold } from "../../trade/Hold.tsx";
import { cashTradeCoin, withRecent, type SwapMarket, type SwapOpen } from "./swap-dialog-model.ts";
import { SwapSession } from "./SwapSession.tsx";
import { warmAggregator } from "./swap-aggregator-code.ts";
import type { SwapTradeEnd } from "./use-swap-trading.ts";

type SwapOpener = SwapOpen & Readonly<{ fromShortcut?: boolean }>;
type SwapRequest = SwapOpener & Readonly<{ id: number }>;
export type SwapHostProps = Pick<ComponentProps<typeof SwapSession>, "amounts" | "onPair"> & Readonly<{
  request: SwapRequest | null;
  onClose: () => void;
  /** Reads the eligible board rows with live figures, for the picker and the bought coin's price, while the dialog is open. */
  markets?: () => readonly SwapMarket[];
  trendingLimit?: number;
  desktopQuickPicks?: boolean;
  /** A trade filled: the screen's celebration. */
  onTraded?: (end: SwapTradeEnd) => void;
  /** True from the press on the main button until its trade is over. */
  onHeld?: (held: boolean) => void;
  /** Draws the open swap in a place of the page instead of the window. */
  frame?: (steps: SwapSteps & Pick<SwapDialogProps, "selectAmountOnOpen">) => ReactNode;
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
export function useSwapActions(open: (what?: SwapOpener) => void, /** Only where the page has no Swap of its own. */ fallback = false) {
  useShellAction("openHomeSwap", (coinType) => open(coinType ? { from: cashTradeCoin(coinType) } : {}), fallback);
  useShellAction("openSwapByKey", () => open({ fromShortcut: true }), fallback);
}

export function SwapHost({ request, onClose, markets, trendingLimit = HOME_PAGE_DEFAULT, desktopQuickPicks = false, onTraded, onHeld, amounts, onPair, frame }: SwapHostProps) {
  // The last request stays drawn while the dialog closes; a new one starts afresh.
  const [shown, setShown] = useState(request);
  if (request !== null && request !== shown) setShown(request);
  // The dialog mounts again when the trading code is here. An amount typed by then is not selected, or the next digit would replace it.
  const [typedIn, setTypedIn] = useState<number | null>(null);
  const [recent, setRecent] = useState<readonly WalletCoinView[]>([]);
  useEffect(() => idleCode(warmAggregator), []);
  if (shown === null || (frame && request === null)) return null;
  const selectAmount = (coin: unknown) => typedIn === shown.id ? false : shown.fromShortcut ? coin === null : undefined;
  return (
    <SwapSession key={shown.id} active={request !== null} amounts={amounts} onPair={onPair} desktopQuickPicks={desktopQuickPicks} markets={markets} onClose={onClose} onRecent={(coin) => setRecent((list) => withRecent(list, coin))} onTraded={onTraded} recent={recent} request={shown} trendingLimit={trendingLimit}>
      {(steps, held) => {
        const swap = { ...steps, onAmount: (text: string) => { setTypedIn(shown.id); steps.onAmount(text); }, selectAmountOnOpen: selectAmount(steps.view.get.coin) };
        return <><Hold held={held} onHeld={onHeld} />{frame ? frame(swap) : <SwapDialog {...swap} onOpenChange={(open) => { if (!open) onClose(); }} open={request !== null} />}</>;
      }}
    </SwapSession>
  );
}
