import type { ComponentType } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

import type { ToastCoin } from "#web/components/blast-ui/Toasts.tsx";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import { useViewerScope } from "./use-theses.ts";

/** The coins a thesis can be on, and what a press on one does. */
export type CoinPicker = ComponentType<Readonly<{ onPick: (coin: ToastCoin) => void }>>;

type Window = Readonly<{
  open: boolean;
  /** Kept while the window closes, so it still names its coin. Null on the step that picks one. */
  coin: ToastCoin | null;
  /** That step, where it starts with one. It comes with the page that opens it, so no other page loads it. */
  Picker: CoinPicker | null;
  /** Who opened it: nobody else sees it. */
  viewer: string;
}>;

/** The window a thesis is written in away from the coin's page. */
export const thesisWindow = createStore<Window>()(() => ({ open: false, coin: null, Picker: null, viewer: "" }));

/** On a coin just bought. */
export function openThesisWindow(viewer: string, coin: ToastCoin): void {
  thesisWindow.setState({ open: true, coin, Picker: null, viewer });
}

/** On a coin still to pick. */
export function openThesisPicker(viewer: string, Picker: CoinPicker): void {
  thesisWindow.setState({ open: true, coin: null, Picker, viewer });
}

/** Picks the coin, or goes back to the coins. */
export function pickThesisCoin(coin: ToastCoin | null): void {
  thesisWindow.setState({ coin });
}

export function closeThesisWindow(): void {
  thesisWindow.setState({ open: false });
}

/** Words begun and not posted, by viewer and coin. */
const drafts = createStore<Readonly<Record<string, string>>>()(() => ({}));

/** The words begun on a coin: the same in its window and on its page, and still there after either was closed. */
export function useThesisDraft(coinType: string) {
  const key = `${useViewerScope()} ${coinKey(coinType) ?? coinType}`;
  return {
    text: useStore(drafts, (all) => all[key] ?? ""),
    setText: (text: string) => drafts.setState({ [key]: text }),
    /** The words went out. Others begun since stay. */
    clear: (sent: string) => drafts.setState((all) => all[key] === sent ? { [key]: "" } : all),
  };
}
