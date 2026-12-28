import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { IndicatorsExample } from "./ChartIndicatorsMenu.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-indicators-off", title: "Indicators: all off (the default)", frame: "desktop", render: () => <IndicatorsExample /> },
  { id: "coin-indicators-on", title: "Indicators: moving averages and RSI on", frame: "desktop", render: () => <IndicatorsExample initial={["MA", "RSI"]} /> },
  { id: "coin-indicators-changed", title: "Indicators: the viewer's own RSI length, and no VWAP on daily candles", frame: "desktop", render: () => <IndicatorsExample initial={["RSI"]} numbers={{ RSI: [10] }} missing={{ BLAST_VWAP: "4h candles or less" }} /> },
];

export default examples;
