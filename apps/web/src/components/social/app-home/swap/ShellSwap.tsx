"use client";

import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useShellPortfolioContext } from "../../shell-portfolio-context";
import { shownRows } from "../desktop/desktop-home-model";
import { useShellKey } from "../desktop/use-shell-key.ts";
import { SwapHost, useSwap, useSwapActions } from "./SwapHost.tsx";

/** Outside Home the rail, the Swap key, phone tab and cash rows share one dialog. Coin-specific trades keep their own opener. */
export function ShellSwap() {
  const phone = usePhoneLayout();
  const swap = useSwap({ guestPreview: phone });
  const { refresh } = useShellPortfolioContext();
  useSwapActions(swap.open);
  useShellKey("swap", () => swap.open({ fromShortcut: true }));
  return <SwapHost {...swap.host} desktopQuickPicks={!phone} onTraded={refresh} trendingLimit={phone ? undefined : shownRows("trending", 0)} />;
}
