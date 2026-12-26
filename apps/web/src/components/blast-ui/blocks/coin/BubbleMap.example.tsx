import type { KitExample } from "../../kit/catalog/example.ts";
import { BubbleMapExample } from "./BubbleMap.example.client.tsx";

const examples: KitExample[] = [
  { id: "bubble-map", title: "Wallet map: groups, a developer, services and holders in no group", frame: "both", render: () => <BubbleMapExample /> },
];
export default examples;
