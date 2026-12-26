import type { KitExample } from "../../kit/catalog/example.ts";
import { HeaderFacts } from "./HeaderFacts.tsx";

const examples: KitExample[] = [
  {
    id: "header-facts-graduated", title: "Every figure: volume, holders and the high", frame: "both",
    render: () => <HeaderFacts facts={[
      { label: "24h volume", value: "$184K" }, { label: "Holders", value: "1,284" }, { label: "USD high", value: "$212K" },
    ]} />,
  },
  {
    id: "header-facts-bonding", title: "On the curve", frame: "both",
    render: () => <HeaderFacts facts={[
      { label: "24h volume", value: "$9.4K" }, { label: "Holders", value: "86" }, { label: "USD high", value: "$31.7K" },
    ]} />,
  },
  {
    id: "header-facts-no-high", title: "A listed coin: its chart starts late, so no high", frame: "both",
    render: () => <HeaderFacts facts={[
      { label: "24h volume", value: "$443K" }, { label: "Holders", value: "3,263" }, { label: "USD high", value: null },
    ]} />,
  },
  {
    id: "header-facts-missing", title: "No figure for the volume: its place and label stay", frame: "both",
    render: () => <HeaderFacts facts={[
      { label: "24h volume", value: undefined }, { label: "Holders", value: "3,234" }, { label: "USD high", value: "$212K" },
    ]} />,
  },
  {
    id: "header-facts-waiting", title: "Figures still arriving", frame: "both",
    render: () => <HeaderFacts waiting facts={[
      { label: "24h volume", value: "$184K" }, { label: "Holders", value: undefined }, { label: "USD high", value: undefined },
    ]} />,
  },
];

export default examples;
