/**
 * Which part of the wallet is open, shared by every opener on Home (the footer's funds buttons, the
 * portfolio's Deposit/Withdraw/Bridge, the phone header's wallet pill) and the one `WalletHost`.
 * A module store, so an opener needs no provider: `openWallet` from anywhere, `useWalletOpen` for `aria-expanded`.
 */
import { useSyncExternalStore } from "react";

import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";

/** `wallet`: the phone wallet sheet (the desktop opens Deposit instead); a tab: that tab or flow sheet. */
export type WalletView = "wallet" | WalletTab | null;

let view: WalletView = null;
const listeners = new Set<() => void>();

function set(next: WalletView) {
  if (next === view) return;
  view = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const read = () => view;
const readServer = (): WalletView => null;

/** Opens the wallet on `tab`, or the phone wallet sheet (the desktop's Deposit) when left out. Signed out, it opens sign-in. */
export function openWallet(tab?: WalletTab): void {
  set(tab ?? "wallet");
}

/** Shows another part of the open wallet, or closes it (`null`). */
export function showWallet(next: WalletView): void {
  set(next);
}

/** The open part of the wallet, or null. */
export function useWalletView(): WalletView {
  return useSyncExternalStore(subscribe, read, readServer);
}

/** Whether any part of the wallet is open: the opener's `aria-expanded`. */
export function useWalletOpen(): boolean {
  return useWalletView() !== null;
}
