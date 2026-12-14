import type { KitExample } from "./catalog/example.ts";
import { CheckboxInput } from "./CheckboxInput.tsx";

const examples: KitExample[] = [
  { id: "input-check-off", title: "Off", frame: "both", render: () => (<label><CheckboxInput  /> Verified</label>) },
  { id: "input-check-on", title: "On", frame: "both", render: () => (<label><CheckboxInput defaultChecked /> Verified</label>) },
  { id: "input-check-native", title: "Native", frame: "both", render: () => (<label><CheckboxInput look="native" /> Verified</label>) },
  { id: "input-check-disabled", title: "Disabled", frame: "both", render: () => (<label><CheckboxInput disabled /> Verified</label>) },
];

export default examples;
