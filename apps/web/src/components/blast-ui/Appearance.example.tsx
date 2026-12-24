import type { KitExample } from "./kit/catalog/example.ts";
import { Example } from "./Appearance.example.client.tsx";

const examples: KitExample[] = [
  { id: "appearance", title: "Theme and guide", frame: "desktop", height: 480, render: () => <Example /> },
];
export default examples;
