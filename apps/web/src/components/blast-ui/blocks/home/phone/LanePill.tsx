"use client";

import clsx from "clsx";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { useLayoutEffect, useRef } from "react";

import { takeEarlyChoice } from "../../../early-choice.ts";
import { Chip } from "../../../kit/Chip.tsx";
import type { PhoneLane } from "./coin.ts";
import { touchPress } from "./touch-press.ts";
import styles from "./LanePill.module.css";

/** `id` is kit.css's lane key, which sets each lane's colour. */
const LANES: ReadonlyArray<Readonly<{ lane: PhoneLane; id: "new" | "almost" | "grad"; name: string }>> = [
  { lane: "new", id: "new", name: "New" },
  { lane: "graduating", id: "almost", name: "Bonding" },
  { lane: "graduated", id: "grad", name: "Graduated" },
];

export type LanePillProps = Readonly<{
  lane: PhoneLane;
  onLane: (lane: PhoneLane) => void;
  /** The card's live swipe position, 0 to 2 (`PhoneListCard`'s `onSwipe`): the thumb and the lights follow the finger. */
  position?: number | null;
  /** New has coins the user has not seen: the dot on New while another lane is shown. */
  fresh?: boolean;
  /** Counts coins landing on top of New; each new count makes the New label glow once. */
  arrival?: number;
}>;

/**
 * Launches' floating lane switch above the tab bar: New, Bonding, Graduated on glass, with a
 * thumb under the chosen lane that slides with the card while the user swipes.
 */
export function LanePill({ lane, onLane, position = null, fresh = false, arrival = 0 }: LanePillProps) {
  const bar = useRef<HTMLDivElement>(null);
  const index = LANES.findIndex((one) => one.lane === lane);

  // While a swipe is under way the thumb tracks the pager frame by frame; at rest the chosen lane's
  // data attribute holds it, so the server render already shows it in place.
  useLayoutEffect(() => {
    const node = bar.current;
    if (!node) return;
    if (position === null) node.style.removeProperty("--p");
    else node.style.setProperty("--p", position.toFixed(3));
  }, [position]);

  return (
    <div className={clsx("m-sub", styles.pill)} data-second-bar="">
      <RadioGroup
        aria-label="Launch stage"
        className={clsx("mn-lanes", styles.lanes)}
        data-p={index}
        onValueChange={(next) => onLane(next as PhoneLane)}
        ref={bar}
        value={lane}
      >
        <span aria-hidden="true" className={clsx("mn-lthumb", styles.thumb)} />
        {LANES.map((one, n) => {
          const dot = n === 0 && fresh && lane !== "new";
          const glow = n === 0 && arrival ? (arrival % 2 ? "ln-glw-a" : "ln-glw-b") : undefined;
          return (
            <Radio.Root {...touchPress} aria-label={one.name} className={styles.lane} data-lane={one.id} data-n={n} key={one.lane} nativeButton ref={takeEarlyChoice} render={<Chip />} value={one.lane}>
              <span className={glow} key={glow ? arrival : "name"}>{one.name}</span>
              {dot ? (
                <>
                  <span aria-hidden="true" className="tdot" />
                  <span className="vh">, new</span>
                </>
              ) : null}
            </Radio.Root>
          );
        })}
      </RadioGroup>
    </div>
  );
}
