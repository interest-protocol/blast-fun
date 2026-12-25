"use client";

import { useEffect, useEffectEvent } from "react";
import { shortcutBlocked } from "#web/components/blast-ui/nav.ts";
import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useShellPortfolioContext } from "../../shell-portfolio-context";
import { hotkeyTarget, shownRows } from "../desktop/desktop-home-model";
import { useDesktopPrefs } from "../desktop/desktop-prefs.ts";
import { SwapHost, useSwap, useSwapActions } from "./SwapHost.tsx";

/** The trader's own Swap key (S), heard as on Home, which listens for all of its keys itself. */
function useSwapKey(open: () => void) {
  const { keys } = useDesktopPrefs();
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const target = hotkeyTarget(event, keys, shortcutBlocked(event.target));
    if (target?.kind !== "action" || target.action !== "swap") return;
    event.preventDefault();
    open();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);
}

/** Outside Home the rail, the Swap key, phone tab and cash rows share one window. Coin-specific trades keep their own opener. */
function PageOpeners({ open }: Readonly<{ open: ReturnType<typeof useSwap>["open"] }>) {
  useSwapActions(open);
  useSwapKey(() => open({ fromShortcut: true }));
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
    {home ? <EarlyHomeOpener open={swap.open} /> : <PageOpeners open={swap.open} />}
    <SwapHost {...swap.host} desktopQuickPicks={!phone} onTraded={refresh} trendingLimit={phone ? undefined : shownRows("trending", 0)} />
  </>;
}
