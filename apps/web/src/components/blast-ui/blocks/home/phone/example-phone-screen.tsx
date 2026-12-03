"use client";

/*
 * The phone Home's Launches screen for the floating blocks' examples: the list card under the
 * sticky header, the lane pill and the tab bar with the profile menu over it, all wired together
 * the way the screen wires them (the pill follows the card's swipe, the menu floats in the frame).
 */
import { useEffect, useState } from "react";

import type { PhoneLane } from "./coin.ts";
import { TabsExample } from "./example-phone-live.tsx";
import { LaunchesExample } from "./example-phone-lists.tsx";
import { PhoneStage, StageSection } from "./example-phone-stage.tsx";
import { LanePill } from "./LanePill.tsx";
import { PhoneProfileMenu } from "./PhoneProfileMenu.tsx";
import { PhoneTabBar } from "./PhoneTabBar.tsx";

const LANES: readonly PhoneLane[] = ["new", "graduating", "graduated"];
const NAMES = ["New", "Graduating", "Graduated"] as const;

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
}>;

export function LaunchesScreenExample({ lane = 0, fresh = false, arrivals = false, menuOpen = false, low = false, current = "home", bare = false }: LaunchesScreenStart) {
  const [page, setPage] = useState(lane);
  const [position, setPosition] = useState<number | null>(null);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const [swapOpen, setSwapOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [arrival, setArrival] = useState(0);
  // Opens the menu the way a person does, with a tap on the ball, so focus lands on its first item.
  useEffect(() => {
    if (menuOpen && frame) frame.querySelector<HTMLElement>(".m-pf")?.click();
  }, [menuOpen, frame]);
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

  return (
    <PhoneStage frameRef={setFrame} over={over}>
      <StageSection>
        <TabsExample filter={{ "aria-label": `${NAMES[page]!} filters`, on: false, open: false }} tab="launches" view="list" />
        <LaunchesExample loading onPage={(next) => {
          setPage(next);
          setPosition(null);
        }} onSwipe={setPosition} page={page} />
      </StageSection>
    </PhoneStage>
  );
}
