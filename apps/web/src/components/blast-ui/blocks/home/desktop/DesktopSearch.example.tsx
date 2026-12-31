import type { KitExample } from "../../../kit/catalog/example.ts";
import { SortExample, TabsRowExample } from "./example-row.tsx";

const examples: KitExample[] = [
  {
    id: "desktop-filters-trending",
    title: "Filters popover on Trending: sort and ranges, a range set",
    frame: "desktop",
    height: 640,
    render: () => <TabsRowExample filtersOpen ranges={{ mc: { min: "10K", max: "1M" } }} sort="marketCap" tab="trending" />,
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
