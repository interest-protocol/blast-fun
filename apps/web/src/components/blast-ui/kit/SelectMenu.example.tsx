import type { KitExample } from "./catalog/example.ts";
import { SelectControl } from "./SelectMenu.tsx";

const examples: KitExample[] = [
  { id: "select-menu", title: "List of choices", frame: "both", render: () => <SelectControl aria-label="Interval"><option>1m</option><option>15m</option><option>1h</option></SelectControl> },
  { id: "select-menu-disabled-choice", title: "With a choice that is off", frame: "both", render: () => <SelectControl aria-label="Currency"><option>SUI</option><option>USDC</option><option disabled>USDT</option></SelectControl> },
];

export default examples;
