"use client";

import { HomeDisplay } from "#web/components/blast-ui/controls.ts";

import { initialNavigation } from "#web/lib/first-tap.ts";
import { Activity, Suspense, use, useEffect, useState, useId, useImperativeHandle, useMemo, useRef, type ReactNode, type Ref } from "react";

import type { DehydratedState } from "@tanstack/react-query";
import type { AppHome as AppHomeRead } from "@blast/core/modules/social/contracts/app-home.ts";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { KitToaster } from "#web/components/blast-ui/kit/KitToast.tsx";
import { QuickBuyWalletPending } from "#web/components/blast-ui/kit/quick-buy-wallet.ts";

import { useListRestoration } from "#web/components/blast-ui/list-restoration.ts";

import { parseAppHomePrefs, type AppHomePrefs } from "./app-home-model";
import { DesktopHome } from "./desktop/lazy-desktop-home";
import { PhoneHome } from "./PhoneHome";
import { useUnreadPosts } from "./posts/use-unread-posts.ts";
import { useOnPhone } from "./use-home-board";
import { useHomeController, type QuickBuys } from "./use-home-controller";
import { useHomePrefs } from "./use-home-prefs";
import { useHomeSeeds } from "./use-home-seeds";
import { useQuickBuy, type QuickBuyTap } from "./use-quick-buy";
import styles from "./AppHomeScreen.module.css";

export type AppHomeScreenProps = Readonly<{
  initial: AppHomeRead | null;
  initialPrefs: AppHomePrefs;
  /** Only the public Launches document can start its lane before hydration. */
  publicLaunches?: boolean;
  nowMs: number;
  /** Skip desktop SSR for a phone request. The live viewport always wins after hydration. */
  phoneOnly?: boolean;
  /** The server's first page for the tab Home reopens on, Trending or Posts (`homeSeedState`). */
  seeds: DehydratedState | null;
  topSeed?: Promise<DehydratedState | null>;
  trading: boolean;
}>;

function HomeReceiptDock({ launches }: Readonly<{ launches: boolean }>) {
  const dock = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outlet = dock.current;
    if (!outlet || CSS.supports("selector(:has(*))")) return;
    const shell = outlet.closest("[data-blast-ui]");
    if (!shell) return;
    const sync = () => {
      shell.toggleAttribute("data-top-receipt", Boolean(outlet.querySelector('.k-toast-dock[data-y-position="top"] [data-sonner-toast]')));
    };
    const observer = new MutationObserver(sync);
    observer.observe(outlet, { childList: true, subtree: true });
    sync();
    return () => {
      observer.disconnect();
      shell.removeAttribute("data-top-receipt");
    };
  }, []);
  return <div className={styles.receiptDock} ref={dock}><KitToaster offset={76} phoneOffset={launches ? 144 : 84} /></div>;
}

/**
 * Home. A phone gets the phone Home (`PhoneHome`: the board's phone screen); a wider screen gets the
 * desktop Home (`DesktopHome`: the board's desktop page, with its own rail, header and dock). Before
 * the width is known, phones skip the desktop board and other requests let CSS choose. Only the open tab is mounted, so only its reads and live pools run. The device's
 * choices (the tab, the lane, the view, the filters, the quick buy) live here and in one cookie, which the server reads, so
 * the board paints the first frame as the reader left it.
 */
export function AppHomeScreen(props: AppHomeScreenProps) {
  return <Activity mode="visible"><HomeBoard {...props} /></Activity>;
}

function HomeBoard({ initial, initialPrefs, publicLaunches, nowMs, phoneOnly, seeds, topSeed, trading }: AppHomeScreenProps) {
  // Only delay the initial hydration, never suspend an interactive board.
  const [navigation] = useState(initialNavigation);
  if (navigation) use(navigation);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [prefs, update] = useHomePrefs(initialPrefs);
  // Snapshot only list choices. Positions and Following are URL-backed, and
  // wallet data, balances and financial presets never enter browser history.
  const list = useListRestoration("home", prefs, (saved) => {
    update(() => parseAppHomePrefs(JSON.stringify(saved)));
  }, { restoreOnMount: "history-traversal" });
  // After the prefs: on a return to Home they come from the cookie, the tab the trader left Home on.
  const onPhone = useOnPhone();
  const seedsReady = useHomeSeeds(seeds, nowMs, prefs, onPhone !== null);
  const home = useHomeController(prefs, update);
  const unreadPosts = useUnreadPosts(home.tab === "posts");
  const buy = useRef<QuickBuyTap>(null);
  const tap: QuickBuyTap = (...args) => buy.current?.(...args);
  const desktop = onPhone === null && phoneOnly ? <WidePending /> : onPhone ? null : (
    <Activity mode="visible">
      <DesktopHome topSeed={topSeed} home={home} initial={initial} live={seedsReady && onPhone === false} nowMs={nowMs} tap={tap} trading={trading} unreadPosts={unreadPosts} />
    </Activity>
  );
  return <HomeQuickBuy ref={buy} store={home.quickBuys}>
    <HomeReceiptDock launches={home.tab === "launches"} />
    <HomeDisplay value={{
      open: displayOpen, setOpen: setDisplayOpen,
      focus: Boolean(prefs.focus), top: Boolean(prefs.top),
      setFocus: (focus) => update((now) => ({ ...now, focus })),
      setTop: (top) => update((now) => ({ ...now, top })),
    }}>
    <div data-density={prefs.focus ? "focus" : "standard"} className={styles.history} data-start-lane={publicLaunches ? initialPrefs.lane : undefined} ref={list}>
      <div className={styles.phoneTree}>
        {onPhone === false ? null : (
          <Activity mode="visible">
            <PhoneHome home={home} initial={initial} initialAt={nowMs} live={seedsReady && onPhone === true} nowMs={nowMs} tap={tap} trading={trading} unreadPosts={unreadPosts} />
          </Activity>
        )}
      </div>
      <div className={styles.wideTree}>
        {/* A phone can open in landscape. Never expose the narrow kit above
            its breakpoint while the desktop code loads. */}
        {phoneOnly ? <Suspense fallback={<WidePending />}>{desktop}</Suspense> : desktop}
      </div>
    </div>
    </HomeDisplay>
  </HomeQuickBuy>;
}

function WidePending() {
  return <>
    <noscript>Turn your phone upright to view Home without JavaScript.</noscript>
    <SkeletonRows count={4} label="Home" />
  </>;
}

/** Mounting or settling a trade must not render both lists and every chart again. */
function HomeQuickBuy({ children, store, ref }: Readonly<{ children: ReactNode; store: QuickBuys; ref: Ref<QuickBuyTap> }>) {
  const { tap, runner, waitText } = useQuickBuy(store);
  useImperativeHandle(ref, () => tap, [tap]);
  const waitId = useId();
  const wait = useMemo(() => (waitText === null ? null : { id: waitId, text: waitText }), [waitId, waitText]);
  return <QuickBuyWalletPending value={wait}>
    {wait ? <span id={wait.id} hidden>{wait.text}</span> : null}
    {children}
    {runner}
  </QuickBuyWalletPending>;
}
