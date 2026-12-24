import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import loading from "./CoinLoading.module.css";
import { PlotSkeleton } from "./PlotSkeleton.tsx";

const examples: KitExample[] = [
  { id: "plot-skeleton", title: "Price history on its way", frame: "both", render: () => <PlotSkeleton className={loading.chart} /> },
];

export default examples;
