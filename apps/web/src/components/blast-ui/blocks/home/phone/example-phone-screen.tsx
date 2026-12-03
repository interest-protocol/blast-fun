"use client";

/*
 * The phone Home's Launches screen for the floating blocks' examples: the list card under the
 * sticky header, the lane pill and the tab bar with the profile menu over it, and the Filters sheet
 * on the filter button, all wired together the way the screen wires them (the pill follows the
 * card's swipe, the menu floats in the frame, the sheet shows the chosen lane's filters).
 */
import { useEffect, useState } from "react";

import type { PhoneLane } from "./coin.ts";
import { TabsExample } from "./example-phone-live.tsx";
import { LaunchesExample } from "./example-phone-lists.tsx";
import { PhoneStage, StageSection } from "./example-phone-stage.tsx";
import { ANY, LANE_FILTERS, TRENDING_SORT } from "./home-filters.ts";
import { LanePill } from "./LanePill.tsx";
import { PhoneFilterSheet } from "./PhoneFilterSheet.tsx";
import { PhoneProfileMenu } from "./PhoneProfileMenu.tsx";
import { PhoneTabBar } from "./PhoneTabBar.tsx";
import type { PhoneHomeTab } from "./PhoneTabs.tsx";

const LANES: readonly PhoneLane[] = ["new", "graduating", "graduated"];
const NAMES = ["New", "Graduating", "Graduated"] as const;
const LISTS: readonly PhoneHomeTab[] = ["launches", "trending", "following", "posts"];

/** Each lane's chosen chips by row key (a row left out is Any) and its Known dev box. */
export type LaneChoices = Readonly<Partial<Record<PhoneLane, Readonly<{ rows?: Readonly<Record<string, string>>; known?: boolean }>>>>;

/** Opens a sheet or menu the way a person does, with a tap on its button, so focus moves as it would. */
function useTapOnMount(frame: HTMLElement | null, selector: string, when: boolean) {
  useEffect(() => {
    if (when && frame) frame.querySelector<HTMLElement>(selector)?.click();
  }, [when, frame, selector]);
}

/** A sample coin lands on top of New this often while `arrivals` is on. */
const ARRIVAL_MS = 2400;

export type LaunchesScreenStart = Readonly<{
  lane?: number;
  /** New has unseen coins: its dot shows while another lane is chosen. */
  fresh?: boolean;
  /** Sample coins keep landing on New, so its label glows on each. */
  arrivals?: boolean;
  menuOpen?: boolean;
  /** The wallet holds less than the quick-buy amount. */
  low?: boolean;
  current?: "home" | "search" | null;
  /** Hide the lane pill, as on every Home tab but Launches. */
  bare?: boolean;
  /** Open the chosen lane's Filters sheet. */
  filtersOpen?: boolean;
  /** Filters already set when the screen opens. */
  choices?: LaneChoices;
}>;

export function LaunchesScreenExample({ lane = 0, fresh = false, arrivals = false, menuOpen = false, low = false, current = "home", bare = false, filtersOpen = false, choices = {} }: LaunchesScreenStart) {
  const [page, setPage] = useState(lane);
  const [position, setPosition] = useState<number | null>(null);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const [swapOpen, setSwapOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [arrival, setArrival] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [chosen, setChosen] = useState(choices);
  useTapOnMount(frame, ".m-pf", menuOpen);
  useTapOnMount(frame, ".hm-flt", filtersOpen);
  useEffect(() => {
    if (!arrivals) return;
    const timer = setInterval(() => setArrival((n) => n + 1), ARRIVAL_MS);
    return () => clearInterval(timer);
  }, [arrivals]);

  const over = (
    <>
      {bare ? null : (
        <LanePill arrival={arrival} fresh={fresh} lane={LANES[page]!} onLane={(next) => setPage(LANES.indexOf(next))} position={position} />
      )}
      <PhoneTabBar
        current={current}
        homeHref="#home"
        launchHref="#launch"
        onSwap={() => setSwapOpen((open) => !open)}
        profile={(
          <PhoneProfileMenu container={frame} onOpenChange={setMenu} onQuickBuy={() => setMenu(false)} open={menu} profileHref="#profile"
            quickBuy={{ amount: "10", coin: "SUI", low }} />
        )}
        searchHref="#search"
        swapOpen={swapOpen}
      />
    </>
  );

  const laneKey = LANES[page]!;
  const set = LANE_FILTERS[laneKey];
  const mine = chosen[laneKey] ?? {};
  const rows = set.groups.map((group) => ({ ...group, value: mine.rows?.[group.key] ?? ANY }));
  const on = rows.some((row) => row.value !== ANY) || (set.known && mine.known === true);
  const choose = (next: Readonly<{ rows?: Readonly<Record<string, string>>; known?: boolean }>) => setChosen((all) => ({ ...all, [laneKey]: next }));

  return (
    <PhoneStage frameRef={setFrame} over={over}>
      <StageSection>
        <TabsExample
          filter={{ "aria-label": `${NAMES[page]!} filters${on ? ", set" : ""}`, on, open: sheet }}
          onFilter={() => setSheet((open) => !open)}
          tab="launches"
          view="list"
        />
        <LaunchesExample loading onPage={(next) => {
          setPage(next);
          setPosition(null);
        }} onSwipe={setPosition} page={page} />
      </StageSection>
      <PhoneFilterSheet
        known={set.known ? { on: mine.known === true, onChange: (known) => choose({ ...mine, known }) } : null}
        onOpenChange={setSheet}
        onReset={on ? () => choose({}) : null}
        onRow={(key, value) => choose({ ...mine, rows: { ...mine.rows, [key]: value } })}
        onTabs={() => setSheet(false)}
        open={sheet}
        rows={rows}
        tabs={LISTS}
      />
    </PhoneStage>
  );
}

/** Trending's sort or Following's Verified switch in the Filters sheet, opened on the list's filter button. */
export function ListFiltersExample({ list, sorted = false, verified = false }: Readonly<{ list: "trending" | "following"; sorted?: boolean; verified?: boolean }>) {
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const [sheet, setSheet] = useState(false);
  const [sort, setSort] = useState(sorted ? "gainers" : "trending");
  const [verifiedOnly, setVerifiedOnly] = useState(verified);
  useTapOnMount(frame, ".hm-flt", true);
  const on = list === "trending" ? sort !== "trending" : verifiedOnly;
  const label = list === "trending"
    ? on ? `Filters: sorted by ${TRENDING_SORT.options.find((option) => option.value === sort)?.label ?? ""}` : "Filters"
    : on ? "Filters: verified teams only" : "Filters";
  return (
    <PhoneStage frameRef={setFrame}>
      <StageSection>
        <TabsExample filter={{ "aria-label": label, on, open: sheet }} onFilter={() => setSheet((open) => !open)} tab={list} view={null} />
      </StageSection>
      <PhoneFilterSheet
        onOpenChange={setSheet}
        onReset={on ? () => (list === "trending" ? setSort("trending") : setVerifiedOnly(false)) : null}
        onSort={setSort}
        onTabs={() => setSheet(false)}
        open={sheet}
        sort={list === "trending" ? { ...TRENDING_SORT, value: sort } : null}
        tabs={LISTS}
        verified={list === "following" ? { on: verifiedOnly, onChange: setVerifiedOnly } : null}
      />
    </PhoneStage>
  );
}
