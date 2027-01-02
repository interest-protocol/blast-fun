import type { KitExample } from "../../kit/catalog/example.ts";
import { HeaderFacts } from "./HeaderFacts.tsx";

const examples: KitExample[] = [
  {
    id: "header-facts-graduated", title: "Every figure", frame: "both",
    render: () => <HeaderFacts facts={[
      { label: "24h volume", value: "$184K" }, { label: "Liquidity", value: "$61.2K" }, { label: "Holders", value: "1,284" }, { label: "ATH", value: "$212K" }, { label: "Supply", value: "1B" },
    ]} />,
  },
  {
    id: "header-facts-missing", title: "A figure its read did not bring: a dash holds the place", frame: "both",
    render: () => <HeaderFacts facts={[
      { label: "24h volume", value: "$27.9K" }, { label: "Liquidity", value: "$24.8K" }, { label: "Holders", value: undefined }, { label: "High", place: "ATH", value: "≈$6.39M" }, { label: "Supply", value: "999.9M" },
    ]} />,
  },
  {
    id: "header-facts-uncounted", title: "A listed coin: no place for holders nobody counts, and its high is since Blast began tracking it", frame: "both",
    render: () => <HeaderFacts facts={[
      { label: "24h volume", value: "$27.9K" }, { label: "Liquidity", value: "$24.8K" }, { label: "Holders", value: null }, { label: "High", place: "ATH", value: "≈$6.39M" }, { label: "Supply", value: "999.9M" },
    ]} />,
  },
  {
    id: "header-facts-waiting", title: "Figures still arriving", frame: "both",
    render: () => <HeaderFacts waiting facts={[
      { label: "24h volume", value: "$184K" }, { label: "Liquidity", value: undefined }, { label: "Holders", value: undefined }, { label: "ATH", value: undefined }, { label: "Supply", value: undefined },
    ]} />,
  },
];

export default examples;
