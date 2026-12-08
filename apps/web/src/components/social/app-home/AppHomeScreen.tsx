"use client";

import { useEffect, useId, useRef } from "react";

import type { DehydratedState } from "@tanstack/react-query";
import type { AppHome as AppHomeRead } from "@blast/core/modules/social/contracts/app-home.ts";
import { KitToaster } from "#web/components/blast-ui/kit/KitToast.tsx";
import { QUICK_BUY_WALLET_PENDING_TEXT, QuickBuyWalletPending } from "#web/components/blast-ui/kit/quick-buy-wallet.ts";

import type { AppHomePrefs } from "./app-home-model";
import { DesktopHome } from "./desktop/DesktopHome";
import { PhoneHome } from "./PhoneHome";
import { useUnreadPosts } from "./posts/use-unread-posts.ts";
import { useOnPhone } from "./use-home-board";
import { useHomeController } from "./use-home-controller";
import { useHomePrefs } from "./use-home-prefs";
import { useHomeSeeds } from "./use-home-seeds";
import { useQuickBuy } from "./use-quick-buy";
import styles from "./AppHomeScreen.module.css";

export type AppHomeScreenProps = Readonly<{
  initial: AppHomeRead | null;
  initialPrefs: AppHomePrefs;
  nowMs: number;
  /** The server's first page for the tab Home reopens on, Trending or Posts (`homeSeedState`). */
  seeds: DehydratedState | null;
  trading: boolean;
}>;

function HomeReceiptDock() {
  const dock = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outlet = dock.current;
    if (!outlet || CSS.supports("selector(:has(*))")) return;
    const sync = () => {
      outlet.toggleAttribute("data-top-receipt", Boolean(outlet.querySelector('.k-toast-dock[data-y-position="top"] [data-sonner-toast]')));
    };
    const observer = new MutationObserver(sync);
    observer.observe(outlet, { childList: true, subtree: true });
    sync();
    return () => observer.disconnect();
  }, []);
  return <div ref={dock}><KitToaster /></div>;
}

/**
 * Home. A phone gets the phone Home (`PhoneHome`: the board's phone screen); a wider screen gets the
 * desktop Home (`DesktopHome`: the board's desktop page, with its own rail, header and dock). Before
 * the width is known (the server's paint) both render and CSS shows one. Only the open tab is mounted, so only its reads and live pools run. The device's
 * choices (the tab, the lane, the view, the filters, the quick buy) live here and in one cookie, which the server reads, so
 * both trees paint the first frame as the reader left it.
 */
export function AppHomeScreen({ initial, initialPrefs, nowMs, seeds, trading }: AppHomeScreenProps) {
  const [prefs, update] = useHomePrefs(initialPrefs);
  // After the prefs: on a return to Home they come from the cookie, the tab the trader left Home on.
  const onPhone = useOnPhone();
  const seedsReady = useHomeSeeds(seeds, nowMs, prefs, onPhone !== null);
  const home = useHomeController(prefs, update);
  const unreadPosts = useUnreadPosts(home.tab === "posts");
  const { tap, runner, walletPending } = useQuickBuy(home);
  const walletPendingDescription = useId();
  return <QuickBuyWalletPending value={walletPending ? walletPendingDescription : null}>
    {walletPending ? <span id={walletPendingDescription} hidden>{QUICK_BUY_WALLET_PENDING_TEXT}</span> : null}
    <HomeReceiptDock />
    <div className={styles.phoneTree}>
      {onPhone === false ? null : <PhoneHome home={home} initial={initial} initialAt={nowMs} live={seedsReady && onPhone === true} nowMs={nowMs} tap={tap} trading={trading} unreadPosts={unreadPosts} />}
    </div>
    <div className={styles.wideTree}>
      {onPhone === true ? null : <DesktopHome home={home} initial={initial} live={seedsReady && onPhone === false} nowMs={nowMs} tap={tap} trading={trading} unreadPosts={unreadPosts} />}
    </div>
    {runner}
  </QuickBuyWalletPending>;
}
