import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

import type { ToastCoin } from "#web/components/blast-ui/Toasts.tsx";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import { useViewerScope } from "./use-theses.ts";

type Window = Readonly<{
  open: boolean;
  /** Kept while the window closes, so it still names its coin. */
  coin: ToastCoin | null;
  /** Who opened it: nobody else sees it. */
  viewer: string;
}>;

/** The window a thesis is written in away from the coin's page. */
export const thesisWindow = createStore<Window>()(() => ({ open: false, coin: null, viewer: "" }));

export function openThesisWindow(viewer: string, coin: ToastCoin): void {
  thesisWindow.setState({ open: true, coin, viewer });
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
