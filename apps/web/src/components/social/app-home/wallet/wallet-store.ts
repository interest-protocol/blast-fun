/**
 * Which part of the wallet is open, shared by every opener on Home (the footer's funds buttons, the
 * portfolio's Deposit/Withdraw/Bridge, the phone header's wallet pill) and the `WalletHost` that draws it: the sheet, or a page in the desktop
 * portfolio drawer.
 * A module store, so an opener needs no provider: `openWallet` from anywhere, `useWalletSheetOpen` for `aria-expanded`.
 */
import { useSyncExternalStore } from "react";

import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";
import type { WalletPage } from "#web/components/blast-ui/blocks/home/wallet/wallet-tab.ts";

/** `wallet`: the phone wallet sheet (the desktop opens Deposit instead); a tab: that tab or flow sheet. */
export type MoneyView = "wallet" | WalletTab | null;
/** Sell all opens from your balance too, and goes back there. */
export type WalletView = MoneyView | WalletPage;

/** Where the open wallet shows: its own sheet or dialog, or (desktop) as a page inside the portfolio drawer. */
export type WalletPlace = "sheet" | "drawer";

type WalletState = Readonly<{
  view: WalletView;
  place: WalletPlace;
  /** Opened as the wallet itself, so on a phone its flows go back to the wallet sheet. "Set up wallet" opens Deposit alone. */
  fromWallet: boolean;
}>;

const CLOSED: WalletState = { view: null, place: "sheet", fromWallet: false };
let state = CLOSED;
const listeners = new Set<() => void>();

function set(next: WalletState) {
  if (next.view === state.view && next.place === state.place && next.fromWallet === state.fromWallet) return;
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const read = () => state;
const readServer = (): WalletState => CLOSED;

/**
 * Opens the wallet on `page`, or the phone wallet sheet (the desktop's Deposit) when left out, in its own
 * sheet or, with `place` "drawer", as a page inside the portfolio drawer. Signed out, it opens sign-in.
 */
export function openWallet(page?: WalletPage, place: WalletPlace = "sheet"): void {
  set({ view: page ?? "wallet", place, fromWallet: page === undefined });
}

/** Shows another part of the open wallet, where it already is, or closes it (`null`). A closing window keeps its header. */
export function showWallet(next: WalletView): void {
  set({ ...state, view: next, place: next === null ? "sheet" : state.place });
}

/** Close a wallet only if it still belongs to the surface that is closing. */
export function closeWallet(place: WalletPlace): void {
  if (state.place === place) showWallet(null);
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
