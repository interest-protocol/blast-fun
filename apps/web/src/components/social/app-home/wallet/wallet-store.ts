/**
 * Which part of the wallet is open, shared by every opener on Home (the footer's funds buttons, the
 * portfolio's Deposit/Withdraw/Bridge, the phone header's wallet pill) and the `WalletHost` that draws it: the sheet, or a page in the desktop
 * portfolio drawer.
 * A module store, so an opener needs no provider: `openWallet` from anywhere, `useWalletOpen` for `aria-expanded`.
 */
import { useSyncExternalStore } from "react";

import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";

/** `wallet`: the phone wallet sheet (the desktop opens Deposit instead); a tab: that tab or flow sheet. */
export type WalletView = "wallet" | WalletTab | null;

/** Where the open wallet shows: its own sheet or dialog, or (desktop) as a page inside the portfolio drawer. */
export type WalletPlace = "sheet" | "drawer";

type WalletState = Readonly<{ view: WalletView; place: WalletPlace }>;

let state: WalletState = { view: null, place: "sheet" };
const listeners = new Set<() => void>();

function set(next: WalletState) {
  if (next.view === state.view && next.place === state.place) return;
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
 * Opens the wallet on `tab`, or the phone wallet sheet (the desktop's Deposit) when left out, in its own
 * sheet or, with `place` "drawer", as a page inside the portfolio drawer. Signed out, it opens sign-in.
 */
export function openWallet(tab?: WalletTab, place: WalletPlace = "sheet"): void {
  set({ view: tab ?? "wallet", place });
}

/** Shows another part of the open wallet, where it already is, or closes it (`null`). */
export function showWallet(next: WalletView): void {
  set({ view: next, place: next === null ? "sheet" : state.place });
}

/** The open part of the wallet and where it shows. */
export function useWallet(): WalletState {
  return useSyncExternalStore(subscribe, read, readServer);
}

/** The open part of the wallet, or null. */
export function useWalletView(): WalletView {
  return useWallet().view;
}

/** Whether any part of the wallet is open: the opener's `aria-expanded`. */
export function useWalletOpen(): boolean {
  return useWalletView() !== null;
}
