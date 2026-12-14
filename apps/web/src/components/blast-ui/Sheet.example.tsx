import type { KitExample } from "./kit/catalog/example.ts";
import { SheetStack } from "./Sheet.example.client.tsx";

const examples: KitExample[] = [
  { id: "sheet-stack", title: "Open filters over a phone sheet", frame: "phone", height: 844, render: () => <SheetStack /> },
];
export default examples;
