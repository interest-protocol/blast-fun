import { z } from "zod";

// Telegram acknowledges all older updates as soon as getUpdates receives an offset.
// Retain at most one Telegram page, including completed updates behind a slow one.
export const pageSize = 100;
const page = z
  .array(
    z.looseObject({
      update_id: z
        .int()
        .nonnegative()
        .max(Number.MAX_SAFE_INTEGER - 1),
    }),
  )
  .max(pageSize);
const author = z.object({ from: z.object({ id: z.int().positive() }) });
const event = z.union([z.object({ message: author }), z.object({ callback_query: author })]);

// Only the bot's own parser can identify valid private requests. Untrusted text
// or callback data must never cancel a queue or use another chat's allowance.
export type Admission = {
  sender: number;
  kind: "disconnect" | "pair" | "message" | "callback" | "expired";
};
export type Overflow = { count: number; notified: boolean };
export type TelegramHandler = {
  (update: unknown, overflow?: Overflow): Promise<void>;
  inspect?: (update: unknown) => Admission | null;
};

const maxPending = 5;

type Job = {
  update: z.infer<typeof page>[number];
  sender: number;
  done: boolean;
  kind?: Admission["kind"];
  overflow?: Overflow;
};

export class TelegramQueueError extends Error {
  override readonly name = "TelegramQueueError";
}

export function createTelegramQueue(
  signal: AbortSignal,
  handle: TelegramHandler,
  concurrency: number,
  inspect = handle.inspect,
) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 50) {
    throw new TelegramQueueError("telegram_invalid_concurrency");
  }

  const jobs = new Map<number, Job>();
  const running = new Map<number, Promise<void>>();
  let offset: number | undefined;
  let highest = -1;
  let failed = false;
  let closed = false;
  let drained: (() => void) | undefined;

  function dispatch() {
    // Revocation has a separate lane. No queued request is invalidated on
    // sight, and each grant is resolved again in the authenticated handler.
    for (const job of jobs.values()) {
      if (job.kind === "disconnect" && !job.done) {
        start(job, -job.sender);
      }
    }
    for (const job of jobs.values()) {
      if (job.kind !== "disconnect" && !job.done && !running.has(-job.sender)) {
        // Busy and expiry notices run no user action. Answer taps promptly
        // instead of letting Telegram time them out behind a model response.
        const notice = job.overflow || job.kind === "expired";
        start(job, notice ? -job.sender : job.sender);
      }
    }
  }

  function start(job: Job, lane: number) {
    if (closed || failed || signal.aborted || running.size >= concurrency || running.has(lane)) {
      return;
    }
    running.set(lane, processJob(job, lane));
  }

  async function processJob(job: Job, lane: number) {
    try {
      await handle(job.update, job.overflow);
      job.done = true;
    } catch {
      failed = true;
    } finally {
      running.delete(lane);
      dispatch();
      if (failed || !running.size) {
        drained?.();
      }
    }
  }

  function enqueue(update: Job["update"], notices: Map<number, Overflow>) {
    const input = inspect?.(update);
    const sender = input?.sender ?? (inspect ? 0 : senderId(update));
    const job: Job = { update, sender, done: false, kind: input?.kind };
    if (input?.kind === "message" || input?.kind === "callback") {
      let pending = 0;
      for (const prior of jobs.values()) {
        if (
          prior.sender === sender &&
          !prior.done &&
          !prior.overflow &&
          (prior.kind === "message" || prior.kind === "callback")
        ) {
          pending++;
        }
      }
      if (pending >= maxPending) {
        const notice = notices.get(sender) ?? { count: 0, notified: false };
        if (input.kind === "message") {
          notice.count++;
          notices.set(sender, notice);
        }
        job.overflow = notice;
      }
    }
    jobs.set(update.update_id, job);
  }

  function accept(result: unknown) {
    const parsed = page.safeParse(result);
    if (!parsed.success) {
      throw new TelegramQueueError("telegram_invalid_response");
    }

    const notices = new Map<number, Overflow>();
    let prior = -1;
    for (const update of parsed.data) {
      const id = update.update_id;
      if (
        id <= prior ||
        (id <= highest && !jobs.has(id)) ||
        (offset !== undefined && id < offset)
      ) {
        throw new TelegramQueueError("telegram_invalid_sequence");
      }
      prior = id;
      if (!jobs.has(id) && jobs.size < pageSize) {
        enqueue(update, notices);
        highest = id;
      }
    }
    dispatch();
  }

  function acknowledge() {
    for (const [id, job] of jobs) {
      if (!job.done) {
        break;
      }
      offset = id + 1;
      jobs.delete(id);
    }
  }

  async function nextOffset() {
    acknowledge();
    while (!failed && !signal.aborted && jobs.size === pageSize) {
      await Promise.race(running.values());
      acknowledge();
    }

    if (running.size && !failed && !signal.aborted) {
      // A repeated poll returns unacknowledged IDs immediately. Space these reads
      // while allowing new chats to enter before a slow first response finishes.
      const ready = Promise.withResolvers<void>();
      drained = ready.resolve;
      const timer = setTimeout(drained, 1_000);
      await ready.promise;
      clearTimeout(timer);
      drained = undefined;
      acknowledge();
    }
    if (failed) {
      throw new TelegramQueueError("telegram_handler_failed");
    }
    signal.throwIfAborted();
    return offset;
  }

  async function close() {
    closed = true;
    await Promise.all(running.values());
  }

  return { accept, nextOffset, close };
}

function senderId(update: unknown): number {
  const result = event.safeParse(update);
  if (!result.success) {
    // Invalid inputs share one lane. The handler still authenticates every update.
    return 0;
  }
  const value = result.data;
  return ("message" in value ? value.message : value.callback_query).from.id;
}
