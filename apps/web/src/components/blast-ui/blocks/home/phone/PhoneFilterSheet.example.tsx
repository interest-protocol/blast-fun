import type { KitExample } from "../../../kit/catalog/example.ts";
import { LaunchesScreenExample, ListFiltersExample } from "./example-phone-screen.tsx";

const examples: KitExample[] = [
  { id: "phone-filter-sheet", title: "New lane filters, as on the board", frame: "phone", height: 844, render: () => <LaunchesScreenExample filtersOpen /> },
  {
    id: "phone-filter-sheet-set",
    title: "New lane filters set: Reset shows",
    frame: "phone",
    height: 844,
    render: () => <LaunchesScreenExample choices={{ new: { rows: { win: "60", hold: "50" }, known: true } }} filtersOpen />,
  },
  {
    id: "phone-filter-sheet-desktop-values",
    title: "New lane filters picked on the desktop: 25+ holders and a typed $12.5K cap show as their own chips",
    frame: "phone",
    height: 844,
    render: () => <LaunchesScreenExample choices={{ new: { rows: { hold: "25", mcMin: "12500" }, known: false } }} filtersOpen />,
  },
  { id: "phone-filter-sheet-graduating", title: "Graduating lane filters", frame: "phone", height: 844, render: () => <LaunchesScreenExample filtersOpen lane={1} /> },
  { id: "phone-filter-sheet-graduated", title: "Graduated lane filters", frame: "phone", height: 844, render: () => <LaunchesScreenExample filtersOpen lane={2} /> },
  { id: "phone-filter-sheet-trending", title: "Trending: Sort by", frame: "phone", height: 844, render: () => <ListFiltersExample list="trending" /> },
  { id: "phone-filter-sheet-trending-sorted", title: "Trending sorted by Gainers: Reset shows", frame: "phone", height: 844, render: () => <ListFiltersExample list="trending" sorted /> },
  { id: "phone-filter-sheet-following", title: "Following: Verified switch", frame: "phone", height: 844, render: () => <ListFiltersExample list="following" /> },
];

export default examples;
