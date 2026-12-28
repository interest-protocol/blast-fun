"use client";

import { latePart } from "#web/components/blast-ui/late-code.ts";
import { TradeFormFailed } from "#web/components/blast-ui/LateParts.tsx";
import { SwapLoading } from "#web/components/social/coins/SwapLoading.tsx";
import dynamic from "next/dynamic";
import { CoinTradeVisibility } from "#web/components/social/coins/coin-trade-visibility.ts";
import { use, useContext, useEffect, useState } from "react";

import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { CoinTradeSignerProvider } from "#web/components/launchpad/trade/CoinTradeSignerProvider.tsx";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { tradesInApp } from "@blast/core/web/contracts/trades.ts";

import { cx } from "./cx";

const InlineCoinsHost = dynamic(() => latePart(() => import("#web/components/social/coins/CoinsHost.tsx").then((module) => module.CoinsHost), TradeFormFailed), {
  loading: () => <SwapLoading />,
});

/** The trading-phase rail retains its draft when hidden. Open sales use the purchase box in SaleAside. */
export function SaleTradePanel({ sale }: Readonly<{ sale: SocialPresaleDetail["presale"] }>) {
  const [tabVisible, setTabVisible] = useState(true);
  const visible = useContext(CoinTradeVisibility);
  const setup = use(CurveTradeSetupContext);
  useEffect(() => {
    const updateVisibility = () => setTabVisible(document.visibilityState !== "hidden");
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    return () => document.removeEventListener("visibilitychange", updateVisibility);
  }, []);
  if (!tradesInApp(sale.venue)) return <section className={cx("card side-box")}><div className={cx("side-h")}><h2>Trading</h2></div><p className={cx("plain")}>In-app trading is unavailable for <DexIdentity venue={sale.venue} />.</p></section>;
  const host = <InlineCoinsHost key={sale.presale_id} inlineSale={sale} active={visible && tabVisible} />;
  // Limit and DCA sign through a wallet session, as on a listed coin's page; the shell's setup names the chain.
  const config = setup?.availability.status === "available" ? setup.availability.config : null;
  return config && setup ? <CoinTradeSignerProvider network={config.network} nonce={setup.connection.nonce} privyAppId={setup.connection.privyAppId}>{host}</CoinTradeSignerProvider> : host;
}
