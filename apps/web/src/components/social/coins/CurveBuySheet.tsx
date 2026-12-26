"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { StandaloneCurveTrade } from "#web/components/launchpad/trade/CoinTrade.tsx";
import { TradeUnavailableNotice } from "#web/components/blast-ui/blocks/coin/TradeUnavailableNotice.tsx";
import type { CurveTradeSetup } from "#web/components/launchpad/trade/server-availability.ts";
import { TradeSheet } from "#web/components/launchpad/trade/TradeSheet.tsx";
import type { SocialTradeCoin } from "@blast/core/modules/social/contracts/trades.ts";
import { diagnosticMessage, publicErrorCopy } from "#web/lib/errors.ts";

/** One Home Buy on a coin still on its curve: the launch, the row's coin, and the wallet coin it pays with when only that one covers. */
export type CurveBuy = Readonly<{ launchId: string; coin: SocialTradeCoin; amount?: string; slippageBps?: number; payKey?: string }>;
/** Each press is a new request, so a second press on the same coin reopens its sheet. */
export type CurveBuyRequest = Readonly<{ buy: CurveBuy; seq: number }>;

// The launch read back another coin than the row listed.
const MISMATCHED = diagnosticMessage(publicErrorCopy("trade_coin_mismatch"), { code: "trade_coin_mismatch" });

/**
 * Home's Buy sheet for coins on their curve: the coin page's curve rail, with its amount presets.
 * Each launch keeps one rail. A rail stays mounted while its sheet is open or while one of its
 * trades is unresolved, so closing the sheet or opening another coin never loses a pending buy;
 * a closed rail with nothing held is dropped. When the open coin graduates, `onGraduated` hands
 * it to the swap; a closed one is just dropped.
 */
export function CurveBuySheet({ request, setup, onGraduated }: Readonly<{
  request: CurveBuyRequest;
  setup: CurveTradeSetup;
  onGraduated: (coin: SocialTradeCoin) => void;
}>) {
  const [seen, setSeen] = useState<number | null>(null);
  const [coins, setCoins] = useState<Readonly<Record<string, SocialTradeCoin>>>({});
  const [shown, setShown] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState<ReadonlySet<string>>(() => new Set());
  const [placement, setPlacement] = useState<HTMLDivElement | null>(null);
  const [prefill, setPrefill] = useState<Readonly<{ launchId: string; amount?: string; slippageBps?: number; payKey?: string; seq: number }> | null>(null);
  if (request.seq !== seen) {
    const { launchId, coin, amount, slippageBps, payKey } = request.buy;
    setSeen(request.seq);
    // Every press starts Buy afresh: an amount (in the quote coin), ⚡'s review of a buy only another
    // coin can pay (`payKey`, no amount), or neither, which drops an earlier pick and amount.
    setPrefill({ launchId, amount, slippageBps, payKey, seq: request.seq });
    setCoins(current => ({ ...current, [launchId]: coin }));
    setShown(launchId);
    setOpen(true);
  }

  function graduated(launchId: string) {
    const coin = coins[launchId];
    setCoins(current => withoutLaunch(current, launchId));
    if (launchId !== shown) return;
    setShown(null);
    if (open && coin) {
      setOpen(false);
      onGraduated(coin);
    }
  }

  /** Once the sheet has gone, a closed launch with nothing held is forgotten; a held one stays until it settles. */
  function closed() {
    setShown(null);
    if (shown && !held.has(shown)) setCoins(current => withoutLaunch(current, shown));
  }

  function heldChange(launchId: string, value: boolean) {
    if (!value && launchId !== shown) setCoins(current => withoutLaunch(current, launchId));
    setHeld(current => {
      if (current.has(launchId) === value) return current;
      const next = new Set(current);
      if (value) next.add(launchId);
      else next.delete(launchId);
      return next;
    });
  }

  const { availability } = setup;
  const available = availability.status === "available" ? availability.config : null;
  const mounted = Object.entries(coins).filter(([id]) => id === shown || held.has(id));
  // The rail holds Buy and Sell, so the title names the coin, as the coin page's Trade sheet does.
  const title = shown && coins[shown] ? `Trade $${coins[shown].symbol}` : "Trade";
  return <>
    <TradeSheet open={open} title={title} onClose={() => setOpen(false)} onClosed={closed}>
      {availability.status === "available" ? <div ref={setPlacement} /> : <TradeUnavailableNotice reason={availability.reason} />}
    </TradeSheet>
    {available ? mounted.map(([launchId, coin]) => (
      <CurveRail key={launchId} placement={launchId === shown ? placement : null}>
        <StandaloneCurveTrade
          config={available}
          connection={setup.connection}
          launchId={launchId}
          coin={{ coinType: coin.coin_type, symbol: coin.symbol, iconUrl: coin.icon_url }}
          live
          prefill={prefill?.launchId === launchId ? prefill : undefined}
          onInvalidate={keepHomeLive}
          onMigrated={() => graduated(launchId)}
          onHeldChange={value => heldChange(launchId, value)}
          fallback={<TradeUnavailableNotice reason={MISMATCHED} />}
        />
      </CurveRail>
    )) : null}
  </>;
}

function withoutLaunch(coins: Readonly<Record<string, SocialTradeCoin>>, launchId: string): Readonly<Record<string, SocialTradeCoin>> {
  return Object.fromEntries(Object.entries(coins).filter(([id]) => id !== launchId));
}

/** Home's rows follow the market feed on their own; the rail refreshes its own curve and wallet reads. */
function keepHomeLive() {}

/** One rail's own element: inside the open sheet when it is the one shown, otherwise kept off the page. */
function CurveRail({ placement, children }: Readonly<{ placement: HTMLElement | null; children: ReactNode }>) {
  // react-doctor-disable-next-line react-doctor/no-unguarded-browser-global-in-render-or-hook-init -- This sheet loads only in the browser, after a Buy press; the rail needs its own node from the first render so a held trade survives the sheet closing.
  const [host] = useState(() => document.createElement("div"));
  useEffect(() => {
    if (placement) placement.replaceChildren(host);
    else host.remove();
  }, [placement, host]);
  useEffect(() => () => host.remove(), [host]);
  return createPortal(children, host);
}
