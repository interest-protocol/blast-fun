import { documentVersion, sessionChanged } from "#web/lib/browser-session.ts";

/** Waits before asking again when Blast had no free place, before their jitter. The server has already kept the call in line by then. */
const BUSY_WAITS_MS = [1_000, 2_000] as const;
/** People refused in the same second must not all come back in the same one. */
const BUSY_JITTER_MS = 1_000;

/** What a client of a signed-in route answered, as far as this helper reads it. */
type Answer = Readonly<{ status: string; code?: string; httpStatus?: number; retryAfterSeconds?: number | null }>;

/**
 * Whether the server had no free place for a call. It answers `busy` only when the call did nothing, so nothing was
 * stored or sent, whatever it was for. A `service_unavailable` comes from a route and says no such thing.
 */
export function isBusy(answer: Answer): boolean {
  return answer.status === "refused" && answer.httpStatus === 503 && answer.code === "busy";
}

export type BusyOptions<Result extends Answer = Answer> = Readonly<{
  signal?: AbortSignal;
  /** Blast had no free place, and the call is made again after `waitMs`. */
  onBusy?: (waitMs: number) => void;
  /** The wait is over: from here on the call may do its work. */
  onRepeat?: () => void;
  /** One wait per repeat, for an action that is worth a longer line than the usual two. */
  busyWaitsMs?: readonly number[];
  /** How long the caller waits for an answer. No repeat begins after that, and a wait that would last longer doesn't either. */
  withinMs?: number;
  /** Another answer that is worth asking again. It takes its repeats from the same waits, and `onBusy` doesn't hear of it. */
  alsoAgain?: (answer: Result) => boolean;
}>;

/**
 * Makes a call again, once per wait at most, while Blast is busy. Any other answer is returned as it came.
 *
 * Reading the sign-in takes time too, so every call, the first included, asks `sameAccount` once it has it and before
 * it sends anything more (a resend after a 401), and sends nothing on a no. For a repeat the answer is then the one before.
 */
export async function whileBusy<Result extends Answer>(
  call: (sameAccount: () => boolean) => Promise<Result>,
  options: BusyOptions<Result> = {},
): Promise<Result> {
  const account = watchAccount();
  const end = Date.now() + (options.withinMs ?? Infinity);
  let answer = await call(account.same);
  for (const wait of options.busyWaitsMs ?? BUSY_WAITS_MS) {
    if (options.signal?.aborted) break;
    const busy = isBusy(answer);
    if (!busy && !options.alsoAgain?.(answer)) break;
    const waitMs = Math.round(Math.max(wait, (answer.retryAfterSeconds ?? 0) * 1_000) + Math.random() * BUSY_JITTER_MS);
    if (Date.now() + waitMs >= end) break;
    if (busy) options.onBusy?.(waitMs);
    await pause(waitMs, options.signal);
    // The time is read again: no timer runs while a phone sleeps.
    if (options.signal?.aborted || Date.now() >= end || !account.same()) break;
    options.onRepeat?.();
    const next = await call(account.same);
    if (account.switched()) break;
    answer = next;
  }
  return answer;
}

/** Someone who signed out or switched accounts meanwhile must not have it done by the other account. `switched`: `same` has said no. */
function watchAccount() {
  const session = documentVersion();
  let switched = false;
  return {
    same: () => !(switched ||= documentVersion() !== session || sessionChanged()),
    switched: () => switched,
  };
}

/** Ends early when the caller gives up. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal?.addEventListener("abort", end, { once: true });
  });
}
