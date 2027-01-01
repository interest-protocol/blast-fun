import { createSemaphore, SemaphoreTimeoutError, type Release } from "@blast/server/lib/concurrency.ts";

/** How long a picture waits in line in all: whoever unfurls a link asks once, and shows it without a picture when refused. */
const LINE_WAIT_MS = 3_000;
/** Pictures being read or drawn, for each one drawn at a time. */
const IN_WORK_PER_SLOT = 8;
/** Pictures waiting to start, for each one drawn at a time: about what is drawn within the wait. The next is refused at once. */
const WAITING_PER_SLOT = 8;

type Work<Result> = (slot: () => Promise<Release>) => Promise<Result>;
type Picture<Result> = { readonly result: Promise<Result>; readonly gone: AbortController; asking: number };

/**
 * The pictures' line, one piece of work per key for everyone who asks for it. A picture takes a place before it reads
 * anything, so a burst of links can neither fill the backend with reads nor hold more finished reads than are soon
 * drawn; then it waits for a slot to be drawn in. There are more places than slots, so a slow read keeps no other coin
 * from being drawn. A picture whose askers have all left leaves the line.
 */
export function createPictureLine<Result>(slots: number, waitMs = LINE_WAIT_MS) {
  const places = createSemaphore(slots * IN_WORK_PER_SLOT);
  const drawing = createSemaphore(slots);
  const pictures = new Map<string, Picture<Result>>();

  async function make(work: Work<Result>, gone: AbortSignal): Promise<Result> {
    if (places.waiting >= slots * WAITING_PER_SLOT) throw new SemaphoreTimeoutError();
    const from = performance.now();
    const leave = await places.acquire(waitMs, gone);
    const left = waitMs - (performance.now() - from);
    try {
      return await work(() => drawing.acquire(left, gone));
    } finally {
      leave();
    }
  }

  function pictureOf(key: string, work: Work<Result>): Picture<Result> {
    const known = pictures.get(key);
    if (known) return known;
    const gone = new AbortController();
    const picture: Picture<Result> = { gone, asking: 0, result: make(work, gone.signal) };
    pictures.set(key, picture);
    const forget = () => {
      if (pictures.get(key) === picture) pictures.delete(key);
    };
    picture.result.then(forget, forget);
    return picture;
  }

  return async (key: string, work: Work<Result>, signal?: AbortSignal): Promise<Result> => {
    signal?.throwIfAborted();
    const picture = pictureOf(key, work);
    picture.asking += 1;
    const left = () => {
      picture.asking -= 1;
      if (picture.asking > 0) return;
      // Whoever asks from here on starts anew.
      if (pictures.get(key) === picture) pictures.delete(key);
      picture.gone.abort(signal?.reason);
    };
    signal?.addEventListener("abort", left, { once: true });
    try {
      return await picture.result;
    } finally {
      signal?.removeEventListener("abort", left);
    }
  };
}
