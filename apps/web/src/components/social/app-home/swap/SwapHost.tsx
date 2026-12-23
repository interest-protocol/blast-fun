"use client";

import { lazy, Suspense, useCallback, useEffect, useState, type LazyExoticComponent, type ReactNode } from "react";

import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup } from "#web/components/blast-ui/kit/KitDialog.tsx";
import { Spinner } from "#web/components/blast-ui/kit/Spinner.tsx";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { answerInTime } from "#web/lib/answer-in-time.ts";

import type { WalletCoinView } from "../../coins/coin-model.ts";
import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import type { SwapMarket, SwapOpen } from "./swap-dialog-model.ts";
import type { SwapSession, SwapSessionProps } from "./SwapSession.tsx";
import type { SwapTradeEnd } from "./use-swap-trading.ts";

/** A download that hangs is said to have failed, or the window would wait without a way on. */
const CODE_WAIT_MS = 20_000;

// Every page mounts this host, so the form, the picker and their reads are not part of a first load.
const loadSession = () => import("./SwapSession.tsx");

/** The form and its common trade path are here before the press, once the page has settled. */
function warmSwap() {
  loadSession().then(({ warmAggregator }) => warmAggregator(), () => undefined);
}

/** `lazy` keeps its first answer for good, so a failure leaves a new one for the next opening. */
function lazySession(): LazyExoticComponent<typeof SwapSession> {
  return lazy(() => answerInTime(loadSession, CODE_WAIT_MS, "Swap took too long to load.").then(
    ({ SwapSession }) => ({ default: SwapSession }),
    () => {
      nextSession = lazySession();
      return { default: SwapUnavailable };
    },
  ));
}

let nextSession = lazySession();

export type SwapOpener = SwapOpen & Readonly<{ fromShortcut?: boolean }>;
type SwapRequest = SwapOpener & Readonly<{ id: number }>;
export type SwapHostProps = Readonly<{
  request: SwapRequest | null;
  onClose: () => void;
  /** Eligible board rows with live figures for the picker and bought coin's price. */
  markets?: readonly SwapMarket[];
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
    if (!viewer.signedIn && !guestPreview) {
      signIn();
      return;
    }
    setRequest({ ...what, id: Date.now() });
  }, [viewer.signedIn, guestPreview, signIn]);
  const onClose = useCallback(() => setRequest(null), []);
  return { open, host: { request, onClose } } as const;
}

export function SwapHost({ request, onClose, markets, trendingLimit = HOME_PAGE_DEFAULT, desktopQuickPicks = false, onTraded }: SwapHostProps) {
  // The last request stays drawn while the dialog closes; a new one starts afresh.
  const [shown, setShown] = useState(request);
  const [Session, setSession] = useState(() => nextSession);
  if (request !== null && request !== shown) {
    setShown(request);
    setSession(() => nextSession);
  }
  const [recent, setRecent] = useState<readonly WalletCoinView[]>([]);
  useEffect(() => idleCode(warmSwap), []);
  if (shown === null) return null;
  const active = request !== null;
  return (
    <Suspense fallback={<SwapFrame active={active} onClose={onClose} title="Swap"><SwapWait /></SwapFrame>}>
      <Session key={shown.id} active={active} desktopQuickPicks={desktopQuickPicks} markets={markets} onClose={onClose} onTraded={onTraded} recent={recent} request={shown} setRecent={setRecent} trendingLimit={trendingLimit} />
    </Suspense>
  );
}

type FrameProps = Pick<SwapSessionProps, "active" | "onClose">;

/** The dialog before its form is here, or when it cannot be. */
function SwapFrame({ active, onClose, title, children }: FrameProps & Readonly<{ title: string; children: ReactNode }>) {
  return (
    <KitDialog onOpenChange={(open) => { if (!open) onClose(); }} open={active}>
      <KitDialogPopup className={kitSlots.swapDialog}>
        <KitDialogHeader title={title} />
        {children}
      </KitDialogPopup>
    </KitDialog>
  );
}

function SwapWait() {
  return (
    <div className="k-spinrow" role="status">
      <span className="k-sk-visual"><Spinner /></span>
      <span className="vh">Loading the swap form</span>
    </div>
  );
}

/** Only a failed or hanging download reaches this. */
function SwapUnavailable({ active, onClose }: FrameProps) {
  return (
    <SwapFrame active={active} onClose={onClose} title="Couldn’t load Swap">
      <KitButton block onClick={() => window.location.reload()} size="xl" variant="primary">Reload page</KitButton>
    </SwapFrame>
  );
}
