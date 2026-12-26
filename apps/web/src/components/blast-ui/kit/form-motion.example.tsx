import type { KitExample } from "./catalog/example.ts";
import { SmoothHeightExample } from "./form-motion.example.client.tsx";

const examples: KitExample[] = [
  { id: "smooth-height", title: "A line comes and goes", frame: "both", render: () => <SmoothHeightExample /> },
];

export default examples;
