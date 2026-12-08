import { isCancelledError } from "@tanstack/react-query";

/** How many times a cancelled read is made again before the cancel stands. */
const CANCELLED_REREADS = 3;

/**
 * A wallet read made again after a cancel while the caller still wants it (`signal`); any other failure is
 * thrown. A cancel is no failure: signing in drops every viewer read (`clearViewerQueries`), and the last
 * screen reading a shared wallet entry (the identity, a balance) cancels its fetch when it unmounts, so on a
 * first load the same read can be cancelled more than once.
 */
export async function rereadCancelled<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      if (!isCancelledError(error) || signal?.aborted || attempt >= CANCELLED_REREADS) throw error;
    }
  }
}

/** One wallet read, or null when it failed (`rereadCancelled`, for callers that show their own failure). */
export function readWalletOnce<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T | null> {
  return rereadCancelled(read, signal).catch(() => null);
}
