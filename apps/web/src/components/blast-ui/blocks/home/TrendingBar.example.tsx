import type { KitExample } from "../../kit/catalog/example.ts";
import { KitButton } from "../../kit/KitButton.tsx";
import { HomeEmpty } from "./BlastGirlDance.tsx";
import { BOARD_GRADUATED, BOARD_GRADUATING, BOARD_NEW } from "./phone/example-phone-coins.ts";
import { RowsExample, type RowsExampleRow } from "./phone/example-phone-lists.tsx";
import { TabsExample } from "./phone/example-phone-live.tsx";
import { PhoneStage, StageSection } from "./phone/example-phone-stage.tsx";
import { TrendingBarExample, type TrendingBarStart } from "./TrendingBar.example.client.tsx";

/** Trending's mixed rows (graduated, filling, fresh), and the few that are yours. */
const ALL: readonly RowsExampleRow[] = [
  ...BOARD_GRADUATED.slice(0, 2).map((coin) => ({ coin, lane: "graduated" as const })),
  ...BOARD_GRADUATING.slice(0, 2).map((coin) => ({ coin, lane: "graduating" as const })),
  ...BOARD_NEW.slice(0, 3).map((coin) => ({ coin, lane: "new" as const })),
];
const OWN: readonly RowsExampleRow[] = [ALL[1]!, ALL[3]!, ALL[5]!];

/** Home's phone Trending: its bar over the list, or over the empty state. */
const screen = (start: TrendingBarStart, body: readonly RowsExampleRow[] | string) => (
  <PhoneStage>
    <StageSection>
      <TabsExample filter={{ "aria-label": "Filters", on: false, open: false }} tab="trending" trending={{ timeframe: "24h", worth: "$14.2K", ...start }} view={null} />
      {typeof body === "string"
        ? <HomeEmpty action={<KitButton size="sm" variant="primary">All coins</KitButton>} title={body} />
        : <RowsExample heading="Trending" rows={body} />}
    </StageSection>
  </PhoneStage>
);

const examples: KitExample[] = [
  { id: "trending-bar", title: "Trending over its list", frame: "phone", height: 844, render: () => screen({}, ALL) },
  // The shortest window, picked: all five fit one row at 360.
  { id: "trending-bar-1m", title: "Movers over one minute", frame: "phone", height: 844, render: () => screen({ list: "gainers", timeframe: "1m" }, ALL) },
  { id: "trending-bar-own", title: "Most holders with Positions and Following on: 1h and 24h only", frame: "phone", height: 844, render: () => screen({ list: "mostHeld", held: true, followed: true }, OWN) },
  { id: "trending-bar-empty", title: "Following on, follows nobody", frame: "phone", height: 844, render: () => screen({ followed: true }, "No coins or people followed yet") },
  { id: "trending-bar-desktop", title: "The desktop's one row", frame: "desktop", height: 120, render: () => <><TrendingBarExample frame="desktop" /><TrendingBarExample followed frame="desktop" list="gainers" /></> },
];

export default examples;
