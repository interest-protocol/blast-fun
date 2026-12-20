import type { KitExample } from "./catalog/example.ts";
import { HoverTip } from "./HoverTip.tsx";
import { KitButton } from "./KitButton.tsx";

const examples: KitExample[] = [
  { id: "hover-detail", title: "Row details", frame: "desktop", render: () => (<HoverTip say="MOON" detail={<div>Top 10 <b>38%</b></div>}><KitButton>MOON</KitButton></HoverTip>) },
  { id: "button-hover-tip", title: "Hover or focus", frame: "both", render: () => (<HoverTip say="Buy 2 SUI" hint="One tap"><KitButton>Buy</KitButton></HoverTip>) },
];

export default examples;
