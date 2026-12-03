import type { KitExample } from "../../../kit/catalog/example.ts";
import { BOARD_TYPED, SearchExample } from "./example-search.tsx";

const examples: KitExample[] = [
  {
    // The board's panel opened with nothing typed: Recent, Trending, People, Posts.
    id: "search-panel",
    title: "Search panel (board)",
    frame: "desktop",
    height: 680,
    render: () => <SearchExample />,
  },
  {
    id: "search-panel-typed",
    title: "Search panel, results for a term",
    frame: "desktop",
    height: 520,
    render: () => <SearchExample groups={BOARD_TYPED} query="sto" />,
  },
  {
    id: "search-panel-none",
    title: "Search panel, nothing matched",
    frame: "desktop",
    height: 260,
    render: () => <SearchExample groups={[]} query="zzzz" />,
  },
  {
    id: "search-panel-loading",
    title: "Search panel, first answer on its way",
    frame: "desktop",
    height: 320,
    render: () => <SearchExample groups={[]} loading query="sno" />,
  },
];

export default examples;
