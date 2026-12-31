"use client";

import { PRICE_ALERT_REACHED_MAX, type PriceAlert } from "@blast/core/web/contracts/price-alerts.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { agoText } from "@blast/core/web/format.ts";
import { useEffect, useEffectEvent, useRef } from "react";

import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { Tile } from "#web/components/blast-ui/kit/Tile.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { alertLevelText, crossingKey, unseenAlerts } from "./price-alert-model.ts";
import { takeCrossings } from "./told-crossings.ts";
import { useAlertVisit, usePriceAlertCalls, usePriceAlerts } from "./use-price-alerts.ts";

/** Messages at once. More than these were reached while Blast was closed: the last one counts the rest. */
const AT_ONCE = 3;

const REST = "price-alerts";
/** The alert is named by what it was set to: since then burned coins may have made another market cap of its price. */
const reachedText = (alert: PriceAlert) => `${alert.coin.symbol} reached your ${alertLevelText(alert, alert.coin.quote_symbol)} alert`;

/** Says on any page that a price alert was reached, also one from while Blast was closed. Every crossing is said once. One per account: what it said goes with it. */
export function PriceAlertNews() {
  const accountId = useAlertVisit();
  return accountId === null ? null : <AccountNews key={accountId} />;
}

function AccountNews() {
  const list = usePriceAlerts();
  const calls = usePriceAlertCalls();
  const toast = useToast();
  const told = useRef(new Set<string>());
  const gone = useRef(false);
  const said = useRef(new Set<string>());
  /** Looked at again with the next list, or once this tab is looked at. */
  const again = (fresh: readonly PriceAlert[]) => { for (const alert of fresh) told.current.delete(crossingKey(alert)); };
  const say = (title: string, options: NonNullable<Parameters<typeof toast>[1]> & Readonly<{ id: string }>) => {
    said.current.add(options.id);
    toast(title, { ...options, life: 20_000 });
  };
  const tell = useEffectEvent((fresh: readonly PriceAlert[]) => {
    const shown = fresh.length > AT_ONCE ? fresh.slice(-(AT_ONCE - 1)) : fresh;
    for (const alert of shown) {
      const ago = agoText(alert.reached_ms!, Date.now());
      const when = `Price alert, ${ago === "now" ? "just now" : ago}`;
      const { coin } = alert;
      say(reachedText(alert), { titleContent: <><Tile decorative size="xs" src={coin.icon_url} symbol={coin.symbol} toneKey={coin.coin_type} /> {reachedText(alert)}</>, id: `price-alert ${alert.alert_id}`, sub: alert.trades_lost ? `${when} or earlier` : when, href: coinPagePath(alert.coin.coin_type), link: "View chart" });
    }
    const rest = fresh.slice(0, fresh.length - shown.length);
    if (rest.length) say(`${rest.length} more price alerts were reached`, { id: REST, sub: rest.map(reachedText).slice(-AT_ONCE).join(", ") });
  });
  /** One that another tab says is marked as well: that tab may be gone before it could. */
  const mark = useEffectEvent(async (fresh: readonly PriceAlert[]) => {
    const heard = await calls?.seen(fresh.slice(-PRICE_ALERT_REACHED_MAX));
    if (!heard) again(fresh);
  });
  const missed = useEffectEvent(again);
  useEffect(() => {
    // Not in a tab nobody looks at: the message would be gone before they are back.
    const news = async () => {
      if (!list || document.hidden) return;
      const fresh = unseenAlerts(list).filter((alert) => !told.current.has(crossingKey(alert)));
      if (!fresh.length) return;
      for (const alert of fresh) told.current.add(crossingKey(alert));
      const mine = await takeCrossings(fresh, () => !gone.current && !document.hidden);
      if (mine === null) return missed(fresh);
      if (mine.length) tell(mine);
      void mark(fresh);
    };
    const look = () => { void news(); };
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [list]);
  useEffect(() => {
    gone.current = false;
    const shown = said.current;
    return () => {
      gone.current = true;
      for (const id of shown) dismissToast(id);
    };
  }, []);
  return null;
}
