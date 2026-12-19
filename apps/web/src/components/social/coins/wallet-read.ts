import { isCancelledError } from "@tanstack/react-query";

/** How many times a cancelled read is made again before the cancel stands. */
const CANCELLED_REREADS = 3;

/**
 * One wallet read, or null when it failed. A cancel is no failure, so the read is made again while the caller
 * still wants it (`signal`): signing in drops every viewer read (`clearViewerQueries`), and the last screen
 * reading the shared wallet identity cancels its fetch when it unmounts, so on a first load the same read can
 * be cancelled more than once.
 */
export async function readWalletOnce<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T | null> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      if (!isCancelledError(error) || signal?.aborted || attempt >= CANCELLED_REREADS) return null;
    }
  }
}
