import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { createSemaphore, type Release } from "@blast/server/lib/concurrency.ts";

/** How long a presale buy waits for its turn. The page asks again for a while after that. */
export const PRESALE_TURN_WAIT_MS = 5_000;

/** `atOnce`: how many go at a time. `held`: how many requests may be here at all, those that wait included. */
export type PresalePlacesSize = Readonly<{ atOnce: number; held: number }>;

/** The places of one server in which signed transactions are sent: trades, claims, withdrawals and presale buys. */
export const sendingPlaces = (ordinaryPlaces: number): number => Math.max(1, Math.floor(ordinaryPlaces / 2));

/**
 * What a presale rush may take of a server with this many ordinary places. Of the sending places, three in eight are
 * never a presale buy's, waiting or not, and never a repeat's: other trades always find those.
 */
export function presalePlacesOf(ordinaryPlaces: number, sendsAtOnce: number): Readonly<{ sends: PresalePlacesSize; preparations: PresalePlacesSize }> {
  const held = Math.max(1, Math.floor((sendingPlaces(ordinaryPlaces) * 5) / 8));
  const preparing = Math.max(1, Math.floor(ordinaryPlaces / 8));
  return {
    sends: { atOnce: Math.max(1, Math.min(sendsAtOnce, Math.floor((held * 3) / 5))), held },
    preparations: { atOnce: preparing, held: preparing + Math.floor(ordinaryPlaces / 16) },
  };
}

export type PresalePlaces = Readonly<{
  active: number;
  held: number;
  /** A place for a request that needs no turn, or null when none is left. */
  take(): Release | null;
  /** A place and a turn, first come first served; `busy` without one. Whoever leaves gives up the place in line. */
  turn(signal: AbortSignal): Promise<Release>;
}>;

export function createPresalePlaces(size: PresalePlacesSize): PresalePlaces {
  const turns = createSemaphore(size.atOnce);
  let held = 0;
  const take = (): Release | null => {
    if (held >= size.held) return null;
    held += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      held -= 1;
    };
  };
  return {
    get active() {
      return turns.active;
    },
    get held() {
      return held;
    },
    take,
    async turn(signal) {
      const leave = take();
      if (!leave) throw new PresaleRouteError("busy");
      try {
        const end = await turns.acquire(PRESALE_TURN_WAIT_MS, signal);
        return () => {
          end();
          leave();
        };
      } catch {
        leave();
        throw new PresaleRouteError("busy");
      }
    },
  };
}
