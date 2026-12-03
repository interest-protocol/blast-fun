"use client";

/*
 * The phone Home's Launches screen for the floating blocks' examples: the list card under the
 * sticky header and the lane pill over it, wired together the way the screen wires them (the pill
 * follows the card's swipe).
 */
import { useEffect, useState } from "react";

import type { PhoneLane } from "./coin.ts";
import { TabsExample } from "./example-phone-live.tsx";
import { LaunchesExample } from "./example-phone-lists.tsx";
import { PhoneStage, StageSection } from "./example-phone-stage.tsx";
import { LanePill } from "./LanePill.tsx";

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
  /** Hide the lane pill, as on every Home tab but Launches. */
  bare?: boolean;
}>;

export function LaunchesScreenExample({ lane = 0, fresh = false, arrivals = false, bare = false }: LaunchesScreenStart) {
  const [page, setPage] = useState(lane);
  const [position, setPosition] = useState<number | null>(null);
  const [arrival, setArrival] = useState(0);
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
    </>
  );

  return (
    <PhoneStage over={over}>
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
