"use client";

import type { PriceAlert } from "@blast/core/web/contracts/price-alerts.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { agoText } from "@blast/core/web/format.ts";
import { useEffect, useEffectEvent, useRef } from "react";

import { Tile } from "#web/components/blast-ui/kit/Tile.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { alertLevelText, crossingKey, unseenAlerts } from "./price-alert-model.ts";
import { usePriceAlertCalls, usePriceAlerts } from "./use-price-alerts.ts";

/** Messages at once. More than these were reached while Blast was closed: the last one counts the rest. */
const AT_ONCE = 3;

const reachedText = (alert: PriceAlert) => `${alert.coin.symbol} reached ${alertLevelText(alert, alert.coin.quote_symbol)}`;

/** Says on any page that a price alert was reached, also one from while Blast was closed. Every crossing is said once. */
export function PriceAlertNews() {
  const list = usePriceAlerts();
  const calls = usePriceAlertCalls();
  const toast = useToast();
  const told = useRef(new Set<string>());
  const tell = useEffectEvent((fresh: readonly PriceAlert[]) => {
    const shown = fresh.length > AT_ONCE ? fresh.slice(-(AT_ONCE - 1)) : fresh;
    for (const alert of shown) {
      const ago = agoText(alert.reached_ms!, Date.now());
      const when = `Your price alert, ${ago === "now" ? "just now" : ago}`;
      const { coin } = alert;
      toast(reachedText(alert), { titleContent: <><Tile decorative size="xs" src={coin.icon_url} symbol={coin.symbol} toneKey={coin.coin_type} /> {reachedText(alert)}</>, id: `price-alert ${alert.alert_id}`, sub: alert.trades_lost ? `${when} or earlier` : when, href: coinPagePath(alert.coin.coin_type), link: "View chart", life: 20_000 });
    }
    const rest = fresh.slice(0, fresh.length - shown.length);
    if (rest.length) toast(`${rest.length} more price alerts were reached`, { id: "price-alerts", sub: rest.map(reachedText).slice(-AT_ONCE).join(", "), life: 20_000 });
    void calls?.seen(fresh.slice(-50));
  });
  useEffect(() => {
    // Not in a tab nobody looks at: the message would be gone before they are back.
    const news = () => {
      if (!list || document.hidden) return;
      const fresh = unseenAlerts(list).filter((alert) => !told.current.has(crossingKey(alert)));
      if (!fresh.length) return;
      for (const alert of fresh) told.current.add(crossingKey(alert));
      tell(fresh);
    };
    news();
    document.addEventListener("visibilitychange", news);
    return () => document.removeEventListener("visibilitychange", news);
  }, [list]);
  return null;
}
