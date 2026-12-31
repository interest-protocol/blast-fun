"use client";

import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HomeEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";

import { LANE_EMPTY_WORD, LANE_WORD, NO_CHOICE, NO_TAB_FILTER } from "./app-home-model";
import type { LaunchSelection } from "./LaunchFilters";
import type { HomeController } from "./use-home-controller";
import { FOLLOWING_FAILED } from "./use-following-rows";

export function FollowingEmpty({ why, onAll }: Readonly<{ why: "none" | "quiet"; onAll?: () => void }>) {
  const run = useShellActions();
  if (why === "none") return <HomeEmpty title="No coins or people followed yet"
    action={<KitButton onClick={() => run("openSearch", "people")} size="lg" variant="primary">Find traders</KitButton>} />;
  return <HomeEmpty title="No recent buys from people you follow" action={onAll && <KitButton onClick={onAll} size="lg" variant="primary">All coins</KitButton>} />;
}

export function LaunchEmpty({ personal, home, column, filtered }: Readonly<{
  personal: LaunchSelection;
  home: HomeController;
  column: AppHomeColumn;
  filtered: boolean;
}>) {
  if (personal.reason === "none" || personal.reason === "quiet") {
    return <FollowingEmpty onAll={personal.clear} why={personal.reason} />;
  }
  if (personal.reason === "wallet") return <HomeEmpty title="No positions in this wallet"
    action={<KitButton onClick={personal.clear} size="lg" variant="primary">Browse launches</KitButton>} />;
  if (filtered) return <HomeEmpty title="No coins fit these filters"
    action={<KitButton onClick={() => home.setChoice(column, NO_CHOICE)} size="lg">Reset {LANE_WORD[column]} filters</KitButton>} />;
  if (personal.active) return <EmptyState row role="status" title={personal.held && personal.followed ? "No shared positions" :
    personal.held ? "No positions" : "No recent launches"} />;
  return <HomeEmpty title={LANE_EMPTY_WORD[column]} />;
}

export function TrendingEmpty({ home, filtered = false }: Readonly<{ home: HomeController; filtered?: boolean }>) {
  return filtered ? <HomeEmpty title="No coins fit these filters"
    action={<KitButton onClick={() => home.setTabFilter("trending", NO_TAB_FILTER)} size="lg">Reset filters</KitButton>} />
    : <HomeEmpty title="Nothing trending yet" />;
}

export function FollowingFailed({ error }: Readonly<{ error: string | null }>) {
  return <>{FOLLOWING_FAILED}{error ? <> <DiagnosticCode generic={`${FOLLOWING_FAILED}. Try again.`} message={error} /></> : null}</>;
}
