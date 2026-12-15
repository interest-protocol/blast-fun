import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ChartPriceStatus } from "./ChartPriceStatus.tsx";
import { MarketPriceRow } from "#web/components/social/bonding/CoinPageParts.tsx";

export function ChartPriceExample({ state }: Readonly<{ state: "refreshing" | "delayed" | "ready" }>) {
  return <>
    <MarketPriceRow coinHeader showCurrency={false} price={state === "ready" ? "$0.0000263" : "—"} />
    <ChartPriceStatus state={state} />
  </>;
}

const examples: KitExample[] = [
  { id: "coin-price-refreshing", title: "Opening price refresh", frame: "both", render: () => <ChartPriceExample state="refreshing" /> },
  { id: "coin-price-delayed", title: "Delayed chart price", frame: "both", render: () => <ChartPriceExample state="delayed" /> },
  { id: "coin-price-ready", title: "Current chart price", frame: "both", render: () => <ChartPriceExample state="ready" /> },
];

export default examples;
