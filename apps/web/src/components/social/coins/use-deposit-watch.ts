import { useEffect } from "react";

import { useBalancesContext } from "./balances.tsx";
import type { WalletCoinView } from "./coin-model.ts";

/** How often an open deposit screen reads the wallet again, and for how long at most. */
export const DEPOSIT_POLL_MS = 5_000;
export const DEPOSIT_POLL_LIMIT_MS = 10 * 60_000;

type Held = readonly Pick<WalletCoinView, "coinType" | "atoms">[];

const grew = (before: Held, now: Held) => now.some((coin) => coin.atoms > (before.find((old) => old.coinType === coin.coinType)?.atoms ?? BigInt(0)));

/**
 * "It shows up here in a few seconds": while a deposit address is shown, reads the wallet again and moves every
 * balance when a coin grew. `held` is what the wallet held when the address came up; null makes the first read say it.
 */
export function useDepositWatch(watching: boolean, held: Held | null, readAgain: (signal: AbortSignal) => Promise<Held | null>): void {
  const { changed } = useBalancesContext();
  useEffect(() => {
    if (!watching) return;
    const controller = new AbortController();
    const started = Date.now();
    let before = held;
    const timer = setInterval(async () => {
      if (Date.now() - started > DEPOSIT_POLL_LIMIT_MS || document.visibilityState !== "visible") return;
      const now = await readAgain(controller.signal);
      if (controller.signal.aborted || now === null) return;
      const landed = before !== null && grew(before, now);
      before = now;
      if (landed) changed();
    }, DEPOSIT_POLL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
    // Starts once per deposit screen; `held` seeds the comparison only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching, readAgain, changed]);
}
