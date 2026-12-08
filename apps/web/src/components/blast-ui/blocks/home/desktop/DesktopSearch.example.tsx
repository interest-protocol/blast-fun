import type { KitExample } from "../../../kit/catalog/example.ts";
import { SortExample, TabsRowExample } from "./example-row.tsx";

const examples: KitExample[] = [
  {
    // Following's Filters, opened: Verified only (Launches filters in its lanes).
    id: "desktop-filters",
    title: "Filters popover on Following: Verified",
    frame: "desktop",
    height: 260,
    render: () => <TabsRowExample filtersOpen tab="following" />,
  },
  {
    id: "desktop-filters-set",
    title: "Filters popover on Following, Verified set",
    frame: "desktop",
    height: 260,
    render: () => <TabsRowExample filtersOpen tab="following" verifiedOnly />,
  },
  {
    id: "desktop-filters-trending",
    title: "Filters popover on Trending: sort and ranges, a range set",
    frame: "desktop",
    height: 640,
    render: () => <TabsRowExample filtersOpen ranges={{ mc: { min: "10K", max: "1M" } }} sort="gainers" tab="trending" />,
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
