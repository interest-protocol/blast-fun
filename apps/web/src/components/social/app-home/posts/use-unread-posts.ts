"use client";

/*
 * The dot on Home's Posts tab.
 *
 * It asks `/api/social/feed/new` once when Home paints and again when the reader comes back to the
 * browser tab, at most every five minutes, and only on a device that has read Posts before. It does
 * not ride Home's live hints, as the in-feed pill does: those fire within seconds of any trade
 * anywhere, and a reader sitting on Launches would then ask the backend every five seconds for a
 * dot, on every visible Home. The live pill still covers a reader who is on Posts; this only has to
 * be right when an eye lands on the tab strip.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { SOCIAL_FEED_NEW_PATH, socialFeedNewResponseSchema } from "@blast/core/web/contracts/feed.ts";

import { readPostsSeen, shouldAsk, writePostsSeen } from "./unread-posts.ts";
import { parseSocialResponse } from "#web/components/social/social-api.ts";

/** An answer and the watermark it counted from: a later read moves the watermark and retires it. */
type Answer = Readonly<{ since: number; unread: boolean }>;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** How many For You items are newer than `since`; null where the ask failed or gave nothing readable. */
async function countNewer(since: number, signal: AbortSignal): Promise<number | null> {
  const response = await fetch(`${SOCIAL_FEED_NEW_PATH}?since=${since}`, { credentials: "same-origin", headers: { accept: "application/json" }, signal });
  if (!response.ok) return null;
  const parsed = parseSocialResponse(socialFeedNewResponseSchema, await response.json().catch(() => null));
  return parsed?.data.count ?? null;
}

/**
 * Whether Posts has something this device has not seen. `active` is Posts being the tab on screen:
 * while it is, the dot is off and the watermark moves, so leaving starts the count afresh.
 */
export function useUnreadPosts(active: boolean): boolean {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const askedAt = useRef<number | null>(null);

  // Reading Posts is what clears the dot. The watermark moves on the way in and on the way out, so
  // a long read does not count the posts that arrived while it was on screen, and the next ask is
  // not held back by one made before the read.
  useEffect(() => {
    if (!active) return;
    askedAt.current = null;
    const store = storage();
    writePostsSeen(store, Date.now());
    return () => writePostsSeen(store, Date.now());
  }, [active]);

  const ask = useCallback((signal: AbortSignal) => {
    const now = Date.now();
    const since = readPostsSeen(storage());
    if (since === null || !shouldAsk(since, active, askedAt.current, now)) return;
    askedAt.current = now;
    void countNewer(since, signal).then((count) => {
      if (count !== null) setAnswer({ since, unread: count > 0 });
    }, () => undefined);
  }, [active]);

  useEffect(() => {
    const controller = new AbortController();
    ask(controller.signal);
    const onShow = () => { if (document.visibilityState === "visible") ask(controller.signal); };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      controller.abort();
    };
  }, [ask]);

  // An answer counts only against the watermark it was asked with: the first paint has no answer at
  // all (so the server's frame and the first client frame agree), and opening Posts moves the
  // watermark, which puts the old answer out of date without another ask.
  const seen = readPostsSeen(storage());
  return !active && seen !== null && answer !== null && answer.since === seen && answer.unread;
}
