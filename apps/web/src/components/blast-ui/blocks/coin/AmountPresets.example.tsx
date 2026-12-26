import type { KitExample } from "../../kit/catalog/example.ts";
import { AmountPresetsExample } from "./AmountPresets.example.client.tsx";

const examples: KitExample[] = [
  { id: "amount-presets", title: "Your own percents and Max: Edit sets them", frame: "both", render: () => <AmountPresetsExample start={500} /> },
  { id: "amount-presets-waiting", title: "Its place while the form loads", frame: "both", render: () => <AmountPresetsExample waiting /> },
];

export default examples;
