"use client";

import { SwapLoading } from "#web/components/social/coins/SwapLoading.tsx";
import dynamic from "next/dynamic";
import { CoinTradeVisibility } from "#web/components/social/coins/coin-trade-visibility.ts";
import { useContext, useEffect, useState } from "react";

import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { tradesInApp } from "@blast/core/web/contracts/trades.ts";

import { cx } from "./cx";

const InlineCoinsHost = dynamic(() => import("#web/components/social/coins/CoinsHost.tsx").then((module) => module.CoinsHost), {
  loading: () => <SwapLoading />,
});

/** The trading-phase rail retains its draft when hidden. Open sales use the purchase box in SaleAside. */
export function SaleTradePanel({ sale }: Readonly<{ sale: SocialPresaleDetail["presale"] }>) {
  const [tabVisible, setTabVisible] = useState(true);
  const visible = useContext(CoinTradeVisibility);
  useEffect(() => {
    const updateVisibility = () => setTabVisible(document.visibilityState !== "hidden");
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    return () => document.removeEventListener("visibilitychange", updateVisibility);
  }, []);
  if (!tradesInApp(sale.venue)) return <section className={cx("card side-box")}><div className={cx("side-h")}><h2>Trading</h2></div><p className={cx("plain")}>In-app trading is unavailable for <DexIdentity iconOnly venue={sale.venue} />.</p></section>;
  return <InlineCoinsHost key={sale.presale_id} inlineSale={sale} active={visible && tabVisible} />;
}
