import { CursorGlow } from "./CursorGlow.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "cursor-glow", title: "Move the mouse: the theme's light trails it and text keeps its contrast", frame: "desktop", render: () => <>
    <CursorGlow />
    <p>Paper Moon $4.2M</p>
  </> },
];

export default examples;
