import type { KitExample } from "../../../kit/catalog/example.ts";
import { HomeFrameExample } from "./example-bar.tsx";

const examples: KitExample[] = [
  {
    id: "desktop-preset-empty",
    title: "Quick Buy Settings with an empty wallet",
    frame: "desktop",
    height: 900,
    render: () => <HomeFrameExample who="empty" open="preset" />,
  },
];

export default examples;
