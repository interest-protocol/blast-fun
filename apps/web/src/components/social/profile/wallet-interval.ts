import { OTHER_SCOPES } from "./pnl-client.ts";
import { walletIntervalSchema } from "@blast/core/web/contracts/wallet-research.ts";

const ownPnl = walletIntervalSchema.shape.pnl.extend(OTHER_SCOPES);

export function intervalFor(address: string, period: "1w" | "1m") {
  return walletIntervalSchema.extend({ pnl: ownPnl }).refine(value => value.address === address && value.period === period && value.pnl.period === period
      && (!value.daily_usd.length || (value.daily_usd.length === (period === "1w" ? 8 : 31)
        && value.daily_usd.at(-1) === value.pnl.totals.total_usd)));
}
