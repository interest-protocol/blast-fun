import type { QueryClient } from "@tanstack/react-query";

import { walletCoinBalanceReader } from "../../coins/use-wallet-coin-balance";
import type { AccessTokenSource } from "../../viewer-state-client";

/** Longer than a slow read, short enough that the trader still means the press. */
const PRESS_LIVES_MS = 8_000;

/**
 * What a sale needs to know, or null once the press is too old to act on. A read made offline resumes by
 * itself on reconnect: a late answer is dropped, never sold from.
 */
export async function withinPress<T>(work: Promise<T>, livesMs = PRESS_LIVES_MS): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = Date.now() + livesMs;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), livesMs); });
  try {
    const answer = await Promise.race([work, late]);
    // A tab that slept can hear the answer before its overdue timer.
    return Date.now() < deadline ? answer : null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What the signing wallet really holds, in atoms: its own balance, read past the trader's last trade, never
 * the index the screen lists coins from. Null when it cannot be read.
 */
export function exactBalance(client: QueryClient, token: AccessTokenSource, captureViewer: () => () => boolean, address: string, coinType: string): Promise<string | null> {
  return walletCoinBalanceReader(client, token, captureViewer).read(address, coinType).then(String, () => null);
}
