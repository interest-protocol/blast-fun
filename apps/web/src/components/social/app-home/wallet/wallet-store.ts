/**
 * Which part of the wallet is open, shared by every opener on Home (the footer's funds buttons, the
 * portfolio's Deposit/Withdraw/Bridge, the phone header's wallet pill) and the `WalletHost` that draws it: the sheet, or a page in the desktop
 * portfolio drawer.
 * A module store, so an opener needs no provider: `openWallet` from anywhere, `useWalletSheetOpen` for `aria-expanded`.
 */
import { useLayoutEffect, useSyncExternalStore } from "react";

import { rememberListOrigin, type Position } from "#web/components/blast-ui/list-restoration.ts";
import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";
import type { WalletPage } from "#web/components/blast-ui/blocks/home/wallet/wallet-tab.ts";

/** `wallet`: the phone wallet sheet (the desktop opens Deposit instead); a tab: that tab or flow sheet. */
export type MoneyView = "wallet" | WalletTab | null;
/** Sell all opens from your balance too, and goes back there. */
export type WalletView = MoneyView | WalletPage;

/** Where the open wallet shows: its own sheet or dialog, or (desktop) as a page inside the portfolio drawer. */
export type WalletPlace = "sheet" | "drawer";

type WalletState = Readonly<{ view: WalletView; place: WalletPlace; returnPosition?: Position }>;

let state: WalletState = { view: null, place: "sheet" };
const listeners = new Set<() => void>();

function set(next: WalletState) {
  if (next.view === state.view && next.place === state.place && next.returnPosition === state.returnPosition) return;
  // An explicit dismissal ends this visit. Forward leaves the marker on the previous entry for another Back.
  if (state.returnPosition && !next.returnPosition && window.history.state?.blastWallet?.from === window.location.href) {
    window.history.replaceState({ ...window.history.state, blastWallet: undefined }, "");
  }
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const read = () => state;
const CLOSED: WalletState = { view: null, place: "sheet" };
const readServer = (): WalletState => CLOSED;

/**
 * Opens the wallet on `page`, or the phone wallet sheet (the desktop's Deposit) when left out, in its own
 * sheet or, with `place` "drawer", as a page inside the portfolio drawer. Signed out, it opens sign-in.
 */
export function openWallet(page?: WalletPage, place: WalletPlace = "sheet"): void {
  set({ view: page ?? "wallet", place });
}

/** Shows another part of the open wallet, where it already is, or closes it (`null`). */
export function showWallet(next: WalletView): void {
  set({ view: next, place: next === null ? "sheet" : state.place });
}

/** Close a wallet only if it still belongs to the surface that is closing. */
export function closeWallet(place: WalletPlace): void {
  if (state.place === place) set(CLOSED);
}

/** The open part of the wallet and where it shows. */
export function useWallet(): WalletState {
  return useSyncExternalStore(subscribe, read, readServer);
}

/** The open part of the wallet, or null. */
export function useWalletView(): WalletView {
  return useWallet().view;
}

/** Whether the wallet sheet or one of its flows is open: the phone opener's `aria-expanded`. */
export function useWalletSheetOpen(): boolean {
  const { place, view } = useWallet();
  return place === "sheet" && view !== null;
}

/** Only the history entry behind a holding should reopen the sheet. No balance or account data goes into history. */
export function openHolding(href: string | null, position?: Position) {
  closeWallet("sheet");
  if (href) {
    rememberListOrigin(href, "wallet");
    window.history.replaceState({ ...window.history.state, blastWallet: { from: window.location.href, position } }, "");
  }
}

export function useWalletReturn(enabled: boolean) {
  useLayoutEffect(() => {
    if (!enabled) return;
    const returnToWallet = () => {
      const entry = window.history.state;
      const saved = entry?.blastWallet;
      if (saved?.from !== window.location.href || entry.blastOpening) {
        if (state.returnPosition) closeWallet("sheet");
        return;
      }
      set({ view: "wallet", place: "sheet", returnPosition: saved.position });
    };
    // The destination's signed-in phone header can mount after the router handles popstate.
    returnToWallet();
    window.addEventListener("popstate", returnToWallet, true);
    return () => window.removeEventListener("popstate", returnToWallet, true);
  }, [enabled]);
}
