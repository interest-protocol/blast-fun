"use client";

import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HomeEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";

import { LANE_EMPTY_WORD, LANE_WORD, NO_CHOICE, NO_TAB_FILTER } from "./app-home-model";
import type { LaunchSelection } from "./LaunchFilters";
import type { HomeController } from "./use-home-controller";
import { FOLLOWING_FAILED } from "./use-following-rows";

export function FollowingEmpty({ why, onAll, window }: Readonly<{ why: "none" | "quiet"; onAll: () => void; window: string }>) {
  const run = useShellActions();
  if (why === "none") return <HomeEmpty title="You’re not following anyone yet"
    action={<KitButton onClick={() => run("openSearch", "people")} size="lg" variant="primary">Find traders</KitButton>}>
    Follow a trader to see the coins they buy.
  </HomeEmpty>;
  return <HomeEmpty title="No recent buys" action={<KitButton onClick={onAll} size="lg" variant="primary">All coins</KitButton>}>
    Your traders’ buys from the last {window} appear here.
  </HomeEmpty>;
}

export function LaunchEmpty({ personal, home, column, filtered, lane = false }: Readonly<{
  personal: LaunchSelection;
  home: HomeController;
  column: AppHomeColumn;
  filtered: boolean;
  lane?: boolean;
}>) {
  if (personal.reason === "none" || personal.reason === "quiet") {
    return <FollowingEmpty onAll={personal.clear} why={personal.reason} window="24h" />;
  }
  if (personal.reason === "wallet") return <HomeEmpty title="No positions in this wallet"
    action={<KitButton onClick={personal.clear} size="lg" variant="primary">Browse launches</KitButton>}>
    Coins you hold will show up here.
  </HomeEmpty>;
  if (filtered) return <HomeEmpty lane={lane} title="No coins fit these filters"
    action={<KitButton onClick={() => home.setChoice(column, NO_CHOICE)} size="lg">Reset {LANE_WORD[column]} filters</KitButton>}>
    {personal.active ? "Reset this stage and keep your personal filters." : "See the full list for this stage."}
  </HomeEmpty>;
  if (personal.active) return <HomeEmpty lane={lane} title={personal.held && personal.followed ? "No shared positions" :
    personal.held ? "No positions in this stage" : "No recent buys in this stage"}
    action={<KitButton onClick={personal.clear} size="lg">Show all launches</KitButton>}>
    {personal.followed ? "See coins bought by traders you follow in the last 24h." : "Try another stage or browse all coins."}
  </HomeEmpty>;
  return <HomeEmpty lane={lane} title={LANE_EMPTY_WORD[column]}
    action={<KitButton onClick={() => home.openTab("trending")} size="lg">Explore Trending</KitButton>} />;
}

export function TrendingEmpty({ home, filtered = false }: Readonly<{ home: HomeController; filtered?: boolean }>) {
  return filtered ? <HomeEmpty title="No coins fit these filters"
    action={<KitButton onClick={() => home.setTabFilter("trending", NO_TAB_FILTER)} size="lg">Reset filters</KitButton>} />
    : <HomeEmpty title="Nothing trending yet" action={<KitButton onClick={() => home.openTab("launches")} size="lg" variant="primary">Browse launches</KitButton>}>
      Check out the newest coins while the rankings fill up.
    </HomeEmpty>;
}

export function FollowingFailed({ error }: Readonly<{ error: string | null }>) {
  return <>{FOLLOWING_FAILED}{error ? <> <DiagnosticCode generic={`${FOLLOWING_FAILED}. Try again.`} message={error} /></> : null}</>;
}
