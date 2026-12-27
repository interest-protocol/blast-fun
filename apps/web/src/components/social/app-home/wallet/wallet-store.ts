/**
 * Which part of the wallet is open, shared by every opener on Home (the footer's funds buttons, the
 * portfolio's Deposit/Withdraw/Bridge, the phone header's wallet pill) and the `WalletHost` that draws it: the sheet, or a page in the desktop
 * portfolio drawer.
 * A module store, so an opener needs no provider: `openWallet` from anywhere, `useWalletSheetOpen` for `aria-expanded`.
 */
import { useSyncExternalStore } from "react";

import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";
import type { WithdrawPreset } from "#web/components/blast-ui/blocks/home/wallet/WalletWithdraw.tsx";
import type { WithdrawFailure } from "./wallet-model.ts";
import type { WalletPage } from "#web/components/blast-ui/blocks/home/wallet/wallet-tab.ts";

/** `wallet`: the phone wallet sheet (the desktop opens Deposit instead); a tab: that tab or flow sheet. */
export type MoneyView = "wallet" | WalletTab | null;
/** Sell all opens from your balance too, and goes back there. */
export type WalletView = MoneyView | WalletPage;

/** Where the open wallet shows: its own sheet or dialog, or (desktop) as a page inside the portfolio drawer or the Portfolio page's side card. */
export type WalletPlace = "sheet" | "drawer" | "page";

/** `alone`: opened on a page of its own, as from a payment, so closing it leaves no wallet sheet behind. */
type WalletState = Readonly<{ view: WalletView; place: WalletPlace; alone: boolean }>;

let state: WalletState = { view: null, place: "sheet", alone: false };
const listeners = new Set<() => void>();

/** What is typed in the open Withdraw. A window that changes between narrow and wide draws the form again, and it goes on with this. */
export type WithdrawDraft = Readonly<{
  /** The wallet it was typed for. */
  own: string;
  coinKey: string | null; amount: string; preset: WithdrawPreset | null; to: string;
  /** What the last press came to, as it stands over the button. */
  failure: WithdrawFailure | null;
}>;
let draft: WithdrawDraft | null = null;
export const withdrawDraft = (own: string) => draft?.own === own ? draft : null;
export const keepWithdrawDraft = (next: WithdrawDraft | null) => { draft = state.view === "withdraw" ? next : null; };

function set(next: WalletState) {
  if (next.view === state.view && next.place === state.place && next.alone === state.alone) return;
  // What was typed belongs to one opening of Withdraw, in one place.
  if (next.view !== state.view || next.place !== state.place) draft = null;
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const read = () => state;
const CLOSED: WalletState = { view: null, place: "sheet", alone: false };
const readServer = (): WalletState => CLOSED;

/**
 * Opens the wallet on `page`, or the phone wallet sheet (the desktop's Deposit) when left out, in its own
 * sheet or, with `place` "drawer" or "page", inside the portfolio drawer or the Portfolio page. Signed out, it opens sign-in.
 */
export function openWallet(page?: WalletPage, place: WalletPlace = "sheet"): void {
  set({ view: page ?? "wallet", place, alone: page !== undefined });
}

/** Shows another part of the open wallet, where it already is, or closes it (`null`). A closing window keeps its header. */
export function showWallet(next: WalletView): void {
  set(next === null ? CLOSED : { ...state, view: next });
}

/** Leaves the phone's flow sheet: back to the wallet sheet it came from, or to the page that opened it. */
export function leaveFlow(): void {
  showWallet(state.alone ? null : "wallet");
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
