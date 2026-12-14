"use client";

import { usePathname } from "next/navigation";

import { KitToaster } from "#web/components/blast-ui/kit/KitToast.tsx";
import { PendingPhoneFrame } from "#web/components/blast-ui/AppShell.tsx";
import { LAUNCH_PATH } from "#web/components/blast-ui/nav.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { PhoneFrame, QuickBuySheet } from "./app-home/PhoneFrame";
import { usePortfolio } from "./app-home/portfolio";
import { useOnPhone } from "./app-home/use-home-board";
import { useQuickBuys } from "./app-home/use-home-controller";
import { usePayBalances } from "./app-home/use-home-rows";
import { useQuickBuy } from "./app-home/use-quick-buy";
import { WalletHost } from "./app-home/wallet";

/** Reserve the phone slots during hydration. Desktop never subscribes to phone data. */
export function ShellPhone({ trading }: Readonly<{ trading: boolean }>) {
  const phone = useOnPhone();
  const current = usePathname() === LAUNCH_PATH ? "launch" : null;
  const run = useShellActions();
  if (phone === false) return null;
  if (phone === null) return <PendingPhoneFrame current={current} onSearch={() => run("openSearch")} onSwap={() => run("openTrade")} />;
  return <PhoneControls current={current} trading={trading} />;
}

function PhoneControls({ current, trading }: Readonly<{ current: "launch" | null; trading: boolean }>) {
  const run = useShellActions();
  const [quick] = usePresetPrefs();
  const quickBuys = useQuickBuys();
  const balances = usePayBalances();
  const { tap, runner } = useQuickBuy(quickBuys);
  const portfolio = usePortfolio({ quick, quickBuys, tap, balances, board: null, trading });
  return <>
    {/* Home owns its dock on the board. Elsewhere keep switch failures above the wallet picker. */}
    <KitToaster />
    <PhoneFrame current={current} onSwap={() => run("openTrade")} portfolio={portfolio.state} />
    <QuickBuySheet />
    <WalletHost frame="phone" portfolio={portfolio.phone} />
    {portfolio.runner}
    {runner}
  </>;
}
