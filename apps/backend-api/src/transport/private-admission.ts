import { setTimeout as delay } from "node:timers/promises";

import type { PrivateRouteContract } from "@blast/core/modules/backend-api/private-routes.ts";
import { SOCIAL_ERROR_MESSAGES } from "@blast/core/modules/social/contracts/errors.ts";
import {
  SOCIAL_TRADE_QUOTE_BUSY_RETRY_SECONDS,
  SOCIAL_TRADE_QUOTE_WORKERS,
} from "@blast/core/modules/social/contracts/trades.ts";
import { observeAdmission, type PrivateResourceLane } from "./metrics.ts";
import { refusal } from "./responses.ts";

const limits = {
  quote: 2 * SOCIAL_TRADE_QUOTE_WORKERS,
  trade: 4,
  upload: 2,
  render: 2,
  allowlist: 1,
  "long-work": 4,
} satisfies Record<Exclude<PrivateResourceLane, "perps" | "trending">, number>;

/**
 * Whoever asks for the picture of a shared link never asks again, and one that is already drawn leaves in
 * milliseconds. So a picture that finds no place waits for one, a few of them at a time.
 */
const PICTURE_WAIT_MS = 3_000;

function privateResourceLane(route: PrivateRouteContract): PrivateResourceLane | undefined {
  if (route.id.startsWith("social.app.perps.")) {
    return "perps";
  }
  switch (route.id) {
    case "social.trades.quote":
      return "quote";
    case "social.app.trending":
      return "trending";
    case "social.trades.create":
      return "trade";
  }
  switch (route.resourceClass) {
    case "render":
    case "upload":
      return route.resourceClass;
    case "bulk":
      return route.id === "presale.allowlists.create" ? "allowlist" : "long-work";
    case "provider-heavy":
      return "long-work";
  }
}

export function createPrivateAdmission(ordinaryCapacity: number) {
  const inflight = { quote: 0, trade: 0, upload: 0, render: 0, allowlist: 0, "long-work": 0 };
  // Many phones may ask at once while a venue is slow. They fill their own part of the places and no other work's.
  // Few of them may wait (`waitPlaces` and `VENUE_WAITERS` of the perps reads), so what the server holds is always answered.
  const maxPerps = Math.max(1, Math.floor((ordinaryCapacity * 3) / 8));
  let perps = 0;
  // Every phone reads this list every few seconds. Four of its requests may wait (`WAITERS` of the list's route),
  // and the others leave in milliseconds, unless the request checks before them are slow.
  const maxTrending = Math.max(1, Math.floor(ordinaryCapacity / 8));
  let trending = 0;
  let total = 0;
  let waitingPictures = 0;
  // Each one that waits holds an ordinary place, so a small copy lets fewer wait.
  const maxWaitingPictures = Math.min(16, Math.floor(ordinaryCapacity / 4));
  const capacity = Math.min(8, Math.max(2, Math.floor(ordinaryCapacity / 2)));
  // Leave two permits for other work. Allocate the rest to quotes and trades alternately,
  // quotes first, until their reservations (one per worker and two trades) fill.
  const available = capacity - 2;
  const quotes = Math.min(
    SOCIAL_TRADE_QUOTE_WORKERS,
    available - Math.min(2, Math.floor(available / 2)),
  );
  const trades = Math.min(2, available - quotes);

  function reservePerps() {
    if (perps >= maxPerps) {
      observeAdmission("perps", "busy", { cause: "lane" });
      throw refusal(503, "busy");
    }
    perps++;
    observeAdmission("perps", "admitted");
    return () => {
      perps--;
    };
  }

  function reserveTrending() {
    if (trending >= maxTrending) {
      observeAdmission("trending", "busy", { cause: "lane" });
      throw refusal(503, "busy");
    }
    trending++;
    observeAdmission("trending", "admitted");
    return () => {
      trending--;
    };
  }

  function fullness(
    name: Exclude<PrivateResourceLane, "perps" | "trending">,
  ): "lane" | "aggregate" | undefined {
    if (inflight[name] >= limits[name]) {
      return "lane";
    }
    const reservedForOthers =
      (name === "quote" ? 0 : Math.max(0, quotes - inflight.quote)) +
      (name === "trade" ? 0 : Math.max(0, trades - inflight.trade));
    return total + reservedForOthers >= capacity ? "aggregate" : undefined;
  }

  async function waitForPicturePlace(signal: AbortSignal): Promise<void> {
    if (waitingPictures >= maxWaitingPictures) {
      return;
    }
    const until = performance.now() + PICTURE_WAIT_MS;
    waitingPictures++;
    try {
      while (fullness("render") && performance.now() < until) {
        await delay(25, undefined, { signal });
      }
    } finally {
      waitingPictures--;
    }
  }

  return async (route: PrivateRouteContract, signal: AbortSignal) => {
    const name = privateResourceLane(route);
    if (!name) {
      return;
    }
    if (name === "perps") {
      return reservePerps();
    }
    if (name === "trending") {
      return reserveTrending();
    }
    if (name === "render") {
      await waitForPicturePlace(signal);
    }
    const work = name === "quote" ? "quote" : "other";
    const cause = fullness(name);
    if (cause) {
      observeAdmission(name, "busy", { work, cause });
      throw name === "quote"
        ? refusal(
            503,
            "quote_busy",
            SOCIAL_TRADE_QUOTE_BUSY_RETRY_SECONDS,
            SOCIAL_ERROR_MESSAGES.quote_busy,
          )
        : refusal(503, "busy");
    }
    inflight[name]++;
    total++;
    observeAdmission(name, "admitted", { work });
    return () => {
      inflight[name]--;
      total--;
    };
  };
}
