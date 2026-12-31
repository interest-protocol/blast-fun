"use client";

import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useShellPortfolioContext } from "../../shell-portfolio-context";
import { shownRows } from "../desktop/desktop-home-model";
import { useShellKey } from "../desktop/use-shell-key.ts";
import { SwapHost, useSwap, useSwapActions } from "./SwapHost.tsx";
import { swapToBuy } from "./swap-to-buy.ts";

/** Outside Home the rail, the Swap key, phone tab and cash rows share one window. Coin-specific trades keep their own opener. */
function PageOpeners({ open }: Readonly<{ open: ReturnType<typeof useSwap>["open"] }>) {
  useSwapActions(open);
  useShellKey("swap", () => open({ fromShortcut: true }));
  return null;
}

/** Home opens its own window, with its live lanes, and hears its own keys. Until it has loaded, a press on Swap opens the shell's: the same window, never another one. */
function EarlyHomeOpener({ open }: Readonly<{ open: ReturnType<typeof useSwap>["open"] }>) {
  useShellAction("openEarlySwap", (action) => open(swapToBuy(action)));
  return null;
}

export function ShellSwap({ home }: Readonly<{ home: boolean }>) {
  const phone = usePhoneLayout();
  const swap = useSwap({ guestPreview: phone });
  const { refresh } = useShellPortfolioContext();
  return <>
    {home ? <EarlyHomeOpener open={swap.open} /> : <PageOpeners open={swap.open} />}
    <SwapHost {...swap.host} desktopQuickPicks={!phone} onTraded={refresh} trendingLimit={phone ? undefined : shownRows("trending", 0)} />
  </>;
}
