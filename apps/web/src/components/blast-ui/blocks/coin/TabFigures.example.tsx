import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { TabFigures } from "./TabFigures.tsx";

const examples: KitExample[] = [
  { id: "tab-figures", title: "What a dev did, one figure on its way and one not known", frame: "both", render: () => <TabFigures figures={[
    { label: "Dev holds", value: "0.04%" }, { label: "Dev sold", value: null, pending: true }, { label: "Coins made", value: "4" }, { label: "Graduated", value: null },
  ]} /> },
  { id: "tab-figures-led", title: "Two that lead: what the viewer holds and made", frame: "both", render: () => <TabFigures figures={[
    { label: "You hold", value: "$186.40", lead: true }, { label: "Profit", value: "+$22.10 (+13.4%)", tone: "up", lead: true },
    { label: "Average buy MC", value: "$4.12M" }, { label: "Bought", value: "$240" }, { label: "Sold", value: "$75.70" },
  ]} /> },
];

export default examples;
