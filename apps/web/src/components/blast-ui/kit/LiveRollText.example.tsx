import type { KitExample } from "./catalog/example.ts";
import { LiveRollText } from "./LiveRollText.tsx";

const examples: KitExample[] = [
  { id: "roll-figure", title: "Market cap", frame: "both", render: () => (<LiveRollText text="$12,456.78" />) },
  { id: "roll-price", title: "Tiny price", frame: "both", render: () => (<LiveRollText text="$0.0000026" />) },
];

export default examples;
