import type { KitExample } from "./catalog/example.ts";
import { KitWindowExample } from "./KitWindow.example.client.tsx";

const examples: KitExample[] = [
  { id: "window", title: "Window", frame: "both", render: () => <KitWindowExample /> },
  // A step inside the window, such as picking a coin: the way back stands by the title, Close at the right end.
  { id: "window-step", title: "Window, a step inside", frame: "both", render: () => <KitWindowExample step /> },
];

export default examples;
