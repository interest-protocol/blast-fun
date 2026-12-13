import { HomeEmpty } from "../BlastGirlDance.tsx";
import type { KitExample } from "../../../kit/catalog/example.ts";
import { TabsExample } from "./example-phone-live.tsx";
import { PhoneStage, StageSection } from "./example-phone-stage.tsx";
import { PhoneListCard, type PhoneListCardProps } from "./PhoneListCard.tsx";

const LANES = [
  { key: "new", label: "New", rows: null },
  { key: "graduating", label: "Graduating", rows: null },
  { key: "graduated", label: "Graduated", rows: null },
];

const card = (props: Partial<PhoneListCardProps>) => (
  <PhoneStage>
    <StageSection>
      <TabsExample filter={{ "aria-label": "New filters", on: false, open: false }} tab="launches" view="list" />
      <PhoneListCard heading="Launches" pages={LANES} view="list" {...props} />
    </StageSection>
  </PhoneStage>
);

const examples: KitExample[] = [
  { id: "phone-list-card-loading", title: "List card, first rows on the way", frame: "phone", height: 844, render: () => card({ loading: true }) },
  {
    id: "phone-list-card-empty",
    title: "List card, filters leave nothing",
    frame: "phone",
    height: 844,
    render: () => card({ pages: [{ key: "trending", label: "Trending", empty: <HomeEmpty title="No coins fit these filters" />, rows: null }] }),
  },
];

export default examples;
