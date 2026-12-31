"use client";

/*
 * The Swap window: what opens and closes it, around the one swap session (`SwapSession.tsx`).
 */
import { useCallback, useEffect, useState } from "react";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import { SwapDialog } from "#web/components/blast-ui/blocks/home/swap/SwapDialog.tsx";
import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";

import type { WalletCoinView } from "../../coins/coin-model.ts";
import { decodeTradeAction } from "../../coins/swap-model.ts";
import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import { cashTradeCoin, withRecent, type SwapMarket, type SwapOpen } from "./swap-dialog-model.ts";
import { SwapSession } from "./SwapSession.tsx";
import { warmAggregator } from "./swap-aggregator-code.ts";
import type { SwapTradeEnd } from "./use-swap-trading.ts";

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

/** Swap opened to buy the coin of an encoded trade; SUI is bought with USDC. */
export function swapToBuy(action: string | undefined): SwapOpen {
  const coin = decodeTradeAction(action)?.coin;
  if (!coin) return {};
  return coin.coin_type === SUI_COIN_TYPE ? { from: cashTradeCoin(USDC_COIN_TYPE), to: coin } : { to: coin };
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
  useEffect(() => idleCode(warmAggregator), []);
  if (shown === null) return null;
  return (
    <SwapSession key={shown.id} active={request !== null} desktopQuickPicks={desktopQuickPicks} markets={markets} onClose={onClose} onRecent={(coin) => setRecent((list) => withRecent(list, coin))} onTraded={onTraded} recent={recent} request={shown} trendingLimit={trendingLimit}>
      {(steps) => <SwapDialog {...steps} onOpenChange={(open) => { if (!open) onClose(); }} open={request !== null} selectAmountOnOpen={shown.fromShortcut && steps.view.get.coin === null} />}
    </SwapSession>
  );
}
