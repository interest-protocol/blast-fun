"use client";

import { TRADE_PATH } from "#web/components/blast-ui/nav.ts";
import { useRoutePush } from "#web/components/blast-ui/RouteFeedback.tsx";
import { useShellAction, useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { useShellPortfolioContext } from "../../shell-portfolio-context";
import { shownRows } from "../desktop/desktop-home-model";
import { useShellKey } from "../desktop/use-shell-key.ts";
import { SwapHost, useSwap, useSwapActions } from "./SwapHost.tsx";

/** Outside Home the Trade key opens its page. On that page it only keeps the key, so "/" given to Trade never opens Search there. */
function TradeKey() {
  const push = useRoutePush();
  const here = usePublicPathname() === TRADE_PATH;
  useShellKey("trade", TRADE_PATH ? () => { if (!here) push(TRADE_PATH!); } : null);
  return null;
}

/** Outside Home the rail, the Swap key, phone tab and cash rows share one window. Coin-specific trades keep their own opener. */
function PageOpeners({ open }: Readonly<{ open: ReturnType<typeof useSwap>["open"] }>) {
  const run = useShellActions();
  useSwapActions(open, true);
  // By name, so a page with a place of its own for the swap opens it there.
  useShellKey("swap", () => run("openSwapByKey"));
  return null;
}

/** Home opens its own window, with its live lanes, and hears its own keys. Until it has loaded, a press on Swap opens the shell's: the same window, never another one. */
function EarlyHomeOpener({ open }: Readonly<{ open: ReturnType<typeof useSwap>["open"] }>) {
  useShellAction("openEarlySwap", () => open());
  return null;
}

export function ShellSwap({ home }: Readonly<{ home: boolean }>) {
  const phone = usePhoneLayout();
  const swap = useSwap({ guestPreview: phone });
  const { refresh } = useShellPortfolioContext();
  return <>
    {home ? <EarlyHomeOpener open={swap.open} /> : <><PageOpeners open={swap.open} /><TradeKey /></>}
    <SwapHost {...swap.host} desktopQuickPicks={!phone} onTraded={refresh} trendingLimit={phone ? undefined : shownRows("trending", 0)} />
  </>;
}
