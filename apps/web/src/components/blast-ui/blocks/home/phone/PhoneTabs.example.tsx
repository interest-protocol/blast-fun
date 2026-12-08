import type { KitExample } from "../../../kit/catalog/example.ts";
import { TabsExample } from "./example-phone-live.tsx";
import { PhoneStage, StageSection } from "./example-phone-stage.tsx";

type Start = Parameters<typeof TabsExample>[0];

/** The phone board's first frame: Launches, as a list, New lane filters off. */
const BOARD: Start = { tab: "launches", view: "list", filter: { "aria-label": "New filters", on: false, open: false } };

const tabs = (props: Partial<Start>) => (
  <PhoneStage>
    <StageSection>
      <TabsExample {...BOARD} {...props} />
    </StageSection>
  </PhoneStage>
);

const examples: KitExample[] = [
  { id: "phone-tabs", title: "Tab row, Launches as a list", frame: "phone", height: 844, render: () => tabs({}) },
  {
    id: "phone-tabs-grid-filtered",
    title: "Tab row, grid view, filters set, Following has news",
    frame: "phone",
    height: 844,
    render: () => tabs({ view: "grid", filter: { "aria-label": "New filters, set", on: true, open: false }, unread: { following: true } }),
  },
  {
    id: "phone-tabs-trending",
    title: "Tab row, Trending (no grid), sorted",
    frame: "phone",
    height: 844,
    render: () => tabs({ tab: "trending", view: null, filter: { "aria-label": "Filters: sorted by Market cap", on: true, open: false } }),
  },
  {
    id: "phone-tabs-posts",
    title: "Tab row, Posts (the button opens the tab order)",
    frame: "phone",
    height: 844,
    render: () => tabs({ tab: "posts", view: null, filter: { "aria-label": "Tabs", on: false, open: false, kind: "tabs" } }),
  },
  { id: "phone-tabs-stuck", title: "Tab row, pinned under the header", frame: "phone", height: 844, render: () => tabs({ stuck: true }) },
];

export default examples;
