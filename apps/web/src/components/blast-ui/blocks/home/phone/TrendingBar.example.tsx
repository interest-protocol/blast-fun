import type { KitExample } from "../../../kit/catalog/example.ts";
import { KitButton } from "../../../kit/KitButton.tsx";
import { HomeGridEmpty } from "../BlastGirlDance.tsx";
import { BOARD_GRADUATED, BOARD_GRADUATING, BOARD_NEW } from "./example-phone-coins.ts";
import { RowsExample, type RowsExampleRow } from "./example-phone-lists.tsx";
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

/** Trending's mixed rows (graduated, filling, fresh), and the few a trader's follows bought. */
const ALL: readonly RowsExampleRow[] = [
  ...BOARD_GRADUATED.slice(0, 2).map((coin) => ({ coin, lane: "graduated" as const })),
  ...BOARD_GRADUATING.slice(0, 2).map((coin) => ({ coin, lane: "graduating" as const })),
  ...BOARD_NEW.slice(0, 3).map((coin) => ({ coin, lane: "new" as const })),
];
const FOLLOWED: readonly RowsExampleRow[] = [ALL[1]!, ALL[3]!, ALL[5]!];

type Following = Readonly<{ on: boolean; signedOut?: boolean }>;

/** Home's phone Trending: the five windows and the Following chip (on, 1h or 24h only), over the list or its empty state. */
const following = (state: Following, body: "all" | "followed" | "none" | "quiet") => (
  <PhoneStage>
    <StageSection>
      <TabsExample filter={{ "aria-label": "Filters", on: false, open: false }} tab="trending" trending={{ timeframe: "24h", following: state }} view={null} />
      {body === "none" || body === "quiet"
        ? <HomeGridEmpty action={<KitButton size="sm" variant="primary">All coins</KitButton>}
          title={body === "none" ? "Follow traders to ride their buys" : "Your traders' next buys land here"} />
        : <RowsExample heading={state.on ? "Following" : "Trending"} rows={body === "followed" ? FOLLOWED : ALL} />}
    </StageSection>
  </PhoneStage>
);

const examples: KitExample[] = [
  // The board's Trending tab as it opens: 1 hour, all coins.
  { id: "trending-bar", title: "Trending bar, 1h, all coins", frame: "phone", height: 844, render: () => bar("1h", "all") },
  { id: "trending-bar-24h-blast", title: "Trending bar, 24h, Blast only", frame: "phone", height: 844, render: () => bar("24h", "blast") },
  // The shortest window, picked: all five fit one row at 360.
  { id: "trending-bar-1m", title: "Trending bar, 1m, all coins", frame: "phone", height: 844, render: () => bar("1m", "all") },
  { id: "trending-following-off", title: "Trending, Following chip off", frame: "phone", height: 844, render: () => following({ on: false }, "all") },
  { id: "trending-following-on", title: "Trending, Following on: only coins your traders bought", frame: "phone", height: 844, render: () => following({ on: true }, "followed") },
  { id: "trending-following-none", title: "Trending, Following on, follows nobody", frame: "phone", height: 844, render: () => following({ on: true }, "none") },
  { id: "trending-following-quiet", title: "Trending, Following on, traders quiet", frame: "phone", height: 844, render: () => following({ on: true }, "quiet") },
  { id: "trending-following-signed-out", title: "Trending, signed out: the chip signs in", frame: "phone", height: 844, render: () => following({ on: false, signedOut: true }, "all") },
];

export default examples;
