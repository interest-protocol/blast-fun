import type { KitExample } from "../../../kit/catalog/example.ts";
import { HeaderBarExample } from "./example-bar.tsx";

const examples: KitExample[] = [
  { id: "desktop-hotkeys", title: "Edit or reset Home shortcuts", frame: "desktop", height: 900, render: () => <HeaderBarExample open="shortcuts" /> },
];

export default examples;
