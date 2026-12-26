import type { KitExample } from "../../../kit/catalog/example.ts";
import { BOARD_TYPED, SearchExample } from "./example-search.tsx";

const examples: KitExample[] = [
  {
    // Opened with nothing typed: the Hot cards, then Recent, People, Posts.
    id: "search-panel",
    title: "Search panel (board)",
    frame: "desktop",
    height: 680,
    render: () => <SearchExample />,
  },
  {
    // Without a Hot read: the older first frame, Trending as rows.
    id: "search-panel-no-hot",
    title: "Search panel, no Hot coins read",
    frame: "desktop",
    height: 680,
    render: () => <SearchExample hot={[]} />,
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
