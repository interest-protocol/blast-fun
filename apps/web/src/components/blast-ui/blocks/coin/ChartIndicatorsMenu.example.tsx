import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { IndicatorsExample } from "./ChartIndicatorsMenu.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-indicators-off", title: "Indicators: all off (the default)", frame: "desktop", render: () => <IndicatorsExample /> },
  { id: "coin-indicators-on", title: "Indicators: moving averages and RSI on", frame: "desktop", render: () => <IndicatorsExample initial={["MA", "RSI"]} /> },
];

export default examples;
