import type { KitExample } from "../../kit/catalog/example.ts";
import { HeaderFacts } from "./HeaderFacts.tsx";

const examples: KitExample[] = [
  {
    id: "header-facts-graduated", title: "Graduated coin: liquidity, volume, holders and ATH", frame: "both",
    render: () => <HeaderFacts facts={[
      { label: "Liquidity", value: "$61.2K" }, { label: "24h volume", value: "$184K" },
      { label: "Holders", value: "1,284" }, { label: "ATH", value: "$212K" },
    ]} />,
  },
  {
    id: "header-facts-bonding", title: "On the curve: no pool, so no liquidity", frame: "both",
    render: () => <HeaderFacts facts={[
      { label: "Liquidity", value: null }, { label: "24h volume", value: "$9.4K" },
      { label: "Holders", value: "86" }, { label: "ATH", value: "$31.7K" },
    ]} />,
  },
  {
    id: "header-facts-waiting", title: "Figures still arriving; ATH unknown on a capped history", frame: "both",
    render: () => <HeaderFacts waiting facts={[
      { label: "Liquidity", value: undefined }, { label: "24h volume", value: "$184K" },
      { label: "Holders", value: undefined }, { label: "ATH", value: null },
    ]} />,
  },
];

export default examples;
