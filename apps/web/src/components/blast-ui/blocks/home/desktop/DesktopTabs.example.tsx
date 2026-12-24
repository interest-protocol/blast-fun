import { ExampleTabOrder } from "./DesktopTabs.example.client.tsx";
import type { KitExample } from "../../../kit/catalog/example.ts";
import { TabsRowExample } from "./example-row.tsx";

const examples: KitExample[] = [
  { id: "desktop-tab-order", title: "Reorder Home tabs from another page", frame: "desktop", height: 240, render: () => <ExampleTabOrder /> },
  {
    // The board's first frame: Launches, as a list, nothing filtered.
    id: "desktop-tabs",
    title: "List row (board)",
    frame: "desktop",
    height: 64,
    render: () => <TabsRowExample />,
  },
  {
    id: "desktop-tabs-held-order",
    title: "Positions selected and Display open",
    frame: "desktop",
    height: 480,
    render: () => <TabsRowExample held orderOpen />,
  },
  {
    id: "desktop-tabs-grid-filtered",
    title: "List row on Trending, grid view, a range set, Posts has news",
    frame: "desktop",
    height: 64,
    render: () => <TabsRowExample ranges={{ mc: { min: "10K" } }} tab="trending" unread={{ posts: true }} view="grid" />,
  },
  {
    id: "desktop-tabs-trending-sorted",
    title: "List row, Trending sorted by Market cap",
    frame: "desktop",
    height: 64,
    render: () => <TabsRowExample sort="marketCap" tab="trending" />,
  },
  {
    id: "desktop-tabs-posts",
    title: "List row, Posts (no view switch, no filters)",
    frame: "desktop",
    height: 64,
    render: () => <TabsRowExample tab="posts" />,
  },
  {
    id: "desktop-tabs-order",
    title: "Display dialog open",
    frame: "desktop",
    height: 480,
    render: () => <TabsRowExample orderOpen />,
  },
  {
    id: "desktop-tabs-order-changed",
    title: "Display dialog, order changed",
    frame: "desktop",
    height: 480,
    render: () => <TabsRowExample order={["trending", "launches", "posts"]} orderOpen />,
  },
];

export default examples;
