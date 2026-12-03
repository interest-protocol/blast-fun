import type { KitExample } from "../../../kit/catalog/example.ts";
import { TabsExample } from "./example-phone-live.tsx";
import { PhoneStage, StageSection } from "./example-phone-stage.tsx";
import type { TrendingScope, TrendingTimeframe } from "./TrendingBar.tsx";

const bar = (timeframe: TrendingTimeframe, scope: TrendingScope) => (
  <PhoneStage>
    <StageSection>
      <TabsExample filter={{ "aria-label": "Filters", on: false, open: false }} tab="trending" trending={{ timeframe, scope }} view={null} />
    </StageSection>
  </PhoneStage>
);

const examples: KitExample[] = [
  // The board's Trending tab as it opens: 1 hour, all coins.
  { id: "trending-bar", title: "Trending bar, 1h, all coins", frame: "phone", height: 844, render: () => bar("1h", "all") },
  { id: "trending-bar-24h-blast", title: "Trending bar, 24h, Blast only", frame: "phone", height: 844, render: () => bar("24h", "blast") },
];

export default examples;
