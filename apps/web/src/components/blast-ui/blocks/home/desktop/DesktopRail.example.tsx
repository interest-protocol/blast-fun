import type { KitExample } from "../../../kit/catalog/example.ts";
import { RailExample } from "./example-bar.tsx";

const examples: KitExample[] = [
  {
    // The board's rail on Home, signed in.
    id: "desktop-rail",
    title: "Rail (board)",
    frame: "desktop",
    height: 900,
    render: () => <RailExample />,
  },
  {
    id: "desktop-rail-more",
    title: "Rail, More open",
    frame: "desktop",
    height: 900,
    render: () => <RailExample moreOpen />,
  },
  {
    id: "desktop-rail-search",
    title: "Rail on Search, signed out (no profile ball)",
    frame: "desktop",
    height: 900,
    render: () => <RailExample active="search" signedOut />,
  },
];

export default examples;
