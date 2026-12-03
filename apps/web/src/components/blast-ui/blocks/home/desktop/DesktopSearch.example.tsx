import type { KitExample } from "../../../kit/catalog/example.ts";
import { SortExample, TabsRowExample } from "./example-row.tsx";

const examples: KitExample[] = [
  {
    // The board's Filters on Launches, opened: nothing set.
    id: "desktop-filters",
    title: "Filters popover (board)",
    frame: "desktop",
    height: 520,
    render: () => <TabsRowExample filtersOpen />,
  },
  {
    id: "desktop-filters-set",
    title: "Filters popover, a range and Verified set",
    frame: "desktop",
    height: 520,
    render: () => <TabsRowExample filtersOpen ranges={{ mc: { min: "10K", max: "1M" } }} verifiedOnly />,
  },
  {
    id: "desktop-filters-trending",
    title: "Filters popover on Trending: sort, three ranges",
    frame: "desktop",
    height: 640,
    render: () => <TabsRowExample filtersOpen sort="gainers" tab="trending" />,
  },
  {
    id: "desktop-sort",
    title: "Sort popover on its own button",
    frame: "desktop",
    height: 200,
    render: () => <SortExample />,
  },
  {
    id: "desktop-search-typed",
    title: "Search field with a query",
    frame: "desktop",
    height: 64,
    render: () => <TabsRowExample query="moon" />,
  },
];

export default examples;
