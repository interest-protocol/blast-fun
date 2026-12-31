import type { PrivateRouteContract } from "@blast/core/modules/backend-api/private-routes.ts";
import { SOCIAL_ERROR_MESSAGES } from "@blast/core/modules/social/contracts/errors.ts";
import {
  SOCIAL_TRADE_QUOTE_BUSY_RETRY_SECONDS,
  SOCIAL_TRADE_QUOTE_WORKERS,
} from "@blast/core/modules/social/contracts/trades.ts";
import { sendingPlaces } from "@blast/server/modules/sponsor/presale-places.ts";
import { observeAdmission, type PrivateResourceLane } from "./metrics.ts";
import { refusal } from "./responses.ts";

type SharedLane = "quote" | "trade" | "upload" | "render" | "allowlist" | "long-work";
/** These wait for Sui, the gas pool or a quote and use little of the server itself, so they don't share `capacity`. */
type OwnLane = "presale" | "send" | "money";
type WaitingLane = SharedLane | OwnLane;

const isShared = (name: WaitingLane): name is SharedLane =>
  name !== "presale" && name !== "send" && name !== "money";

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
    case "social.commit.build":
      return "presale";
    case "presale.sponsor.execute":
      return "send";
    case "social.trades.curve-buy":
    case "social.trades.batch":
    case "social.me.claim":
    case "social.me.launch-claims":
    case "social.me.transfers":
    case "social.app.wallet.withdraw":
    case "social.app.wallet.send":
    case "social.bridge.out.prepare":
    case "social.promotions.buy":
    case "social.coin-names.buy":
    case "social.create.publish":
    case "social.create.published":
    case "social.launch.publish":
    case "social.launch.published":
    case "social.vesting.attempt.prepare":
      return "money";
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
  const share = (parts: number) => Math.max(1, Math.floor(ordinaryCapacity / parts));
  const limits: Record<WaitingLane, number> = {
    quote: 2 * SOCIAL_TRADE_QUOTE_WORKERS,
    trade: 4,
    upload: 2,
    render: 2,
    allowlist: 1,
    "long-work": 4,
    presale: share(8),
    // Every trade, claim and withdrawal Blast pays for is sent through here. Presale buys and repeats have a part of
    // it (`presalePlacesOf`), so they never fill it.
    send: sendingPlaces(ordinaryCapacity),
    money: share(8),
  };
  /**
   * Work that would rather wait than be refused: how many at a time, and for how long. Each one that waits holds an
   * ordinary place, so a small copy lets fewer wait. Whoever asks for the picture of a shared link never asks again.
   */
  const lines: Partial<Record<WaitingLane, Readonly<{ places: number; ms: number }>>> = {
    render: { places: Math.min(16, Math.floor(ordinaryCapacity / 4)), ms: 3_000 },
    presale: { places: Math.floor(ordinaryCapacity / 16), ms: 5_000 },
    // Which buy it is, and whether it was already sent, is known only after its record is read.
    send: { places: Math.floor(ordinaryCapacity / 16), ms: 3_000 },
    trade: { places: Math.floor(ordinaryCapacity / 16), ms: 3_000 },
    money: { places: Math.floor(ordinaryCapacity / 16), ms: 3_000 },
  };
  const inflight: Record<WaitingLane, number> = {
    quote: 0,
    trade: 0,
    upload: 0,
    render: 0,
    allowlist: 0,
    "long-work": 0,
    presale: 0,
    send: 0,
    money: 0,
  };
  const line: { name: WaitingLane; enter: () => void }[] = [];
  // Many phones may ask at once while a venue is slow. They fill their own part of the places and no other work's.
  // Few of them may wait (`waitPlaces` and `VENUE_WAITERS` of the perps reads), so what the server holds is always answered.
  const maxPerps = Math.max(1, Math.floor((ordinaryCapacity * 3) / 8));
  let perps = 0;
  // Every phone reads this list every few seconds. Four of its requests may wait (`WAITERS` of the list's route),
  // and the others leave in milliseconds, unless the request checks before them are slow.
  const maxTrending = Math.max(1, Math.floor(ordinaryCapacity / 8));
  let trending = 0;
  let total = 0;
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

  function fullness(name: WaitingLane): "lane" | "aggregate" | undefined {
    if (inflight[name] >= limits[name]) {
      return "lane";
    }
    if (!isShared(name)) {
      return undefined;
    }
    const reservedForOthers =
      (name === "quote" ? 0 : Math.max(0, quotes - inflight.quote)) +
      (name === "trade" ? 0 : Math.max(0, trades - inflight.trade));
    return total + reservedForOthers >= capacity ? "aggregate" : undefined;
  }

  function enter(name: WaitingLane) {
    const change = (by: 1 | -1) => {
      inflight[name] += by;
      if (isShared(name)) {
        total += by;
      }
    };
    change(1);
    return () => {
      change(-1);
      for (const next of [...line]) {
        if (!fullness(next.name)) {
          next.enter();
        }
      }
    };
  }

  /** In line for a place, first come first served. Undefined when the line is full or the wait is over. */
  function waitForPlace(
    name: WaitingLane,
    signal: AbortSignal,
  ): Promise<(() => void) | undefined> | undefined {
    const wait = lines[name];
    if (!wait || line.filter((each) => each.name === name).length >= wait.places) {
      return undefined;
    }
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const leave = () => {
        line.splice(line.indexOf(waiting), 1);
        clearTimeout(timer);
        signal.removeEventListener("abort", gone);
      };
      const waiting = {
        name,
        enter() {
          leave();
          resolve(enter(name));
        },
      };
      const timer = setTimeout(() => {
        leave();
        resolve(undefined);
      }, wait.ms);
      const gone = () => {
        leave();
        reject(signal.reason);
      };
      signal.addEventListener("abort", gone, { once: true });
      line.push(waiting);
    });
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
    const work = name === "quote" ? "quote" : "other";
    const cause = fullness(name);
    const release = cause ? await waitForPlace(name, signal) : enter(name);
    if (!release) {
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
    observeAdmission(name, "admitted", { work });
    return release;
  };
}
