"use client";

import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useShellPortfolioContext } from "../../shell-portfolio-context";
import { shownRows } from "../desktop/desktop-home-model";
import { SwapHost, useSwap } from "./SwapHost.tsx";
import { cashTradeCoin } from "./swap-dialog-model.ts";

/** Outside Home the rail, phone tab and cash rows share one dialog. Coin-specific trades keep their own opener. */
export function ShellSwap() {
  const phone = usePhoneLayout();
  const swap = useSwap({ guestPreview: phone });
  const { refresh } = useShellPortfolioContext();
  useShellAction("openHomeSwap", (key) => swap.open(key ? { from: cashTradeCoin(key) } : {}));
  return <SwapHost {...swap.host} desktopQuickPicks={!phone} onTraded={refresh} trendingLimit={phone ? undefined : shownRows("trending", 0)} />;
}
