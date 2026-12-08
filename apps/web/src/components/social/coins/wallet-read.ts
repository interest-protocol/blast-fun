import { isCancelledError } from "@tanstack/react-query";

/** How many times a cancelled read is made again: a first sign-in changes the principal at most twice ("" → "wallet" → a Privy user). */
const CANCELLED_REREADS = 3;

/**
 * One wallet read, or null when it failed. Signing in drops every viewer read (`clearViewerQueries`), which
 * cancels a read still waiting for its token; that cancel is no failure, so the read runs again while the
 * caller still wants it. A first load can change the principal more than once, so each cancel reads again.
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
