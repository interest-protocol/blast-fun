import { useEffect, useState } from "react";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { readableUsd } from "#web/lib/market-format.ts";

/**
 * A coin page's live browser tab: `QSUI $1.2M · Blast`. The page's metadata serves `QSUI`, which the
 * social layout's `%s · Blast` template completes, so the tab only gains the cap once it is known.
 */
export function coinTabTitle(symbol: string, capUsd: string): string {
  return `${symbol} ${readableUsd(capUsd)} · Blast`;
}

/**
 * Puts the headline's market cap in the browser tab so a trader reads it from another tab. Next's
 * metadata is fixed per request, so this follows the live cap. The last cap holds while a newer price
 * is read, and hidden amounts keep it out of the tab.
 */
export function useCoinTabTitle(symbol: string | undefined, capUsd: string | null) {
  const { amountsHidden } = useShellPrefs();
  const live = symbol && capUsd ? coinTabTitle(symbol, capUsd) : null;
  const [held, setHeld] = useState<Readonly<{ symbol: string; title: string }> | null>(null);
  if (symbol && live && live !== held?.title) setHeld({ symbol, title: live });
  const title = amountsHidden ? null : live ?? (held && held.symbol === symbol ? held.title : null);
  useEffect(() => {
    if (!title) return;
    let served = document.title;
    // Next's metadata <title> can commit after this effect (streamed or on navigation): keep what it set to give back, and win again.
    const apply = () => {
      if (document.title === title) return;
      served = document.title;
      document.title = title;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      if (document.title === title) document.title = served;
    };
  }, [title]);
}
