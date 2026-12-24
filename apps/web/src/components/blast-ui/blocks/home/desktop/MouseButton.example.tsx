import type { KitExample } from "../../../kit/catalog/example.ts";
import { MouseButton } from "./MouseButton.tsx";

const examples: KitExample[] = [
  { id: "mouse-button", title: "The mouse button to press, left and right", frame: "desktop", height: 80, render: () => <><MouseButton button="left" /><MouseButton button="right" /></> },
];

export default examples;
