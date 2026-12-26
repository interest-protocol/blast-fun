import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { MissingRows } from "#web/components/blast-ui/DataList.tsx";
import type { Loadable } from "#web/lib/query/seed.ts";

/** Whether the trading record can be used, and if not, why. */
export function recordState(pnl: Loadable<SocialPnl>, withheld: boolean) {
  if (withheld || pnl.status === "none") return "none";
  if (pnl.status !== "ready") return pnl.status;
  return pnl.value.wallet_sync.status === "ready" ? "ready" : "syncing";
}

/** Under coins whose PnL is not there yet, or could not be read. */
export function resultNotice(state: ReturnType<typeof recordState>, retry?: () => void) {
  if (state === "error") return <MissingRows text="PnL couldn’t load." retry={retry ?? (() => {})} />;
  return state === "syncing" ? <span role="status">PnL is still syncing…</span> : undefined;
}
