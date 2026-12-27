"use client";

import { useState } from "react";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { usePhoneTicker } from "./app-home/use-phone-ticker.tsx";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";

import { PendingPhoneFrame } from "#web/components/blast-ui/AppShell.tsx";
import { LAUNCH_PATH, TRADE_PATH } from "#web/components/blast-ui/nav.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { PhoneFrame, QuickBuySheet } from "./app-home/PhoneFrame";
import { usePortfolio } from "./app-home/portfolio";
import { useOnPhone } from "./app-home/use-home-board";
import { useQuickBuys } from "./app-home/use-home-controller";
import { usePayBalances } from "./app-home/use-home-rows";
import { useQuickBuy } from "./app-home/use-quick-buy";
import { WalletHost } from "./app-home/wallet";

type PhoneTab = "launch" | "trade" | null;

function tabOf(pathname: string | null): PhoneTab {
  if (pathname === LAUNCH_PATH) return "launch";
  return pathname !== null && pathname === TRADE_PATH ? "trade" : null;
}

/** Reserve the phone slots during hydration. Desktop never subscribes to phone data. */
export function ShellPhone({ trading }: Readonly<{ trading: boolean }>) {
  const phone = useOnPhone();
  const pathname = usePublicPathname();
  const current = tabOf(pathname);
  // A coin page has its own strip of recent coins and its own live trades, and the Portfolio page the trades in your coins.
  const strip = !pathname?.startsWith("/coin/") && tabOf(pathname) !== "trade";
  const run = useShellActions();
  if (phone === false) return null;
  if (phone === null) return <PendingPhoneFrame current={current} strip={strip} onSearch={() => run("openSearch")} onSwap={() => run("openHomeSwap")} />;
  return <PhoneControls current={current} trading={trading} strip={strip} />;
}

/** Only mounted after the phone breakpoint is known. Ticks never rerender the wallet. */
function ShellTicker() {
  const [started] = useState(Date.now);
  const nowMs = useNow(started, 30_000);
  return usePhoneTicker({ nowMs, live: true }).ticker;
}

function PhoneControls({ current, trading, strip }: Readonly<{ current: PhoneTab; trading: boolean; strip: boolean }>) {
  const run = useShellActions();
  const [quick] = usePresetPrefs();
  const quickBuys = useQuickBuys();
  const balances = usePayBalances();
  const { tap } = useQuickBuy(quickBuys);
  const portfolio = usePortfolio({ quick, quickBuys, tap, balances, board: null, trading });
  return <>
    <PhoneFrame current={current} ticker={strip && <ShellTicker />} onSwap={() => run("openHomeSwap")} portfolio={portfolio.state} />
    <QuickBuySheet />
    <WalletHost frame="phone" portfolio={portfolio.phone} sellAll={portfolio.sellAll} />
  </>;
}
