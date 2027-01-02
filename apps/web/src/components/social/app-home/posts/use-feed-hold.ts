import { useReducer, useState, useSyncExternalStore } from "react";

import { whileRead, whileTouched, type PhoneHold } from "#web/components/blast-ui/blocks/home/while-read.ts";
import type { PostFrame } from "#web/components/blast-ui/blocks/home/posts/PostParts.tsx";

const onScroll = (notify: () => void) => {
  window.addEventListener("scroll", notify, { passive: true });
  return () => window.removeEventListener("scroll", notify);
};
const useScrolled = () => useSyncExternalStore(onScroll, () => window.scrollY > 0, () => false);

/** `reading`: the feed is held. `back`: its reader has come back to the top, so it lets go once nothing keeps them there. */
export type Hold = Readonly<{ finger: boolean; focus: boolean; reading: boolean; back: boolean }>;
type Change = PhoneHold & Readonly<{ scrolled?: boolean }>;
export const FREE: Hold = { finger: false, focus: false, reading: false, back: false };
const GONE: Change = { finger: false, focus: false, scrolled: false };

/** A phone's feed is held from the first touch until its reader is at the top again, the finger lifted and the focus gone. */
export function nextHold(hold: Hold, { scrolled, ...change }: Change): Hold {
  const { finger, focus } = { ...hold, ...change };
  const back = scrolled === undefined ? hold.back : !scrolled;
  const reading = finger || focus || (hold.reading && !back);
  return { finger, focus, reading, back: back && reading };
}

/** Whether the feed holds still: while somebody is on it or down the page. */
export function useFeedHold(frame: PostFrame) {
  const scrolled = useScrolled();
  const [hold, change] = useReducer(nextHold, FREE);
  const [wasScrolled, setWasScrolled] = useState(scrolled);
  if (wasScrolled !== scrolled) {
    setWasScrolled(scrolled);
    change({ scrolled });
  }
  const phone = frame === "phone";
  return {
    still: scrolled || hold.reading,
    // A mouse that leaves has read; a finger that lifts has not.
    reader: phone ? whileTouched(change) : whileRead((held) => change(held ? { focus: true } : GONE)),
    letGo: () => { if (phone) change(GONE); },
  };
}
