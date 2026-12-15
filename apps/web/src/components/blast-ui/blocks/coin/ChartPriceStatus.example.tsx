import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ChartPriceStatus } from "./ChartPriceStatus.tsx";

const examples: KitExample[] = [
  { id: "coin-price-refreshing", title: "Opening price refresh", frame: "both", render: () => <><strong>—</strong><ChartPriceStatus state="refreshing" /></> },
  { id: "coin-price-delayed", title: "Delayed chart price", frame: "both", render: () => <><strong>—</strong><ChartPriceStatus state="delayed" /></> },
  { id: "coin-price-ready", title: "Current chart price", frame: "both", render: () => <><strong>$0.0000263</strong><ChartPriceStatus state="ready" /></> },
];

export default examples;
