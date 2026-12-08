import { isCancelledError } from "@tanstack/react-query";

/**
 * One wallet read, or null when it failed. Signing in drops every viewer read (`clearViewerQueries`), which
 * cancels a read still waiting for its token; that cancel is no failure, so the read runs once more while
 * the caller still wants it.
 */
export async function readWalletOnce<T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (!isCancelledError(error) || signal?.aborted) return null;
    return read().catch(() => null);
  }
}
