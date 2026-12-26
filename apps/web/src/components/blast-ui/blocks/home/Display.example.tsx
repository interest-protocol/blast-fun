import type { KitExample } from "../../kit/catalog/example.ts";
import { Example } from "./Display.example.client.tsx";

const examples: KitExample[] = [
  { id: "home-display", title: "Top 10 and row density", frame: "desktop", height: 260, render: () => <Example /> },
];
export default examples;
