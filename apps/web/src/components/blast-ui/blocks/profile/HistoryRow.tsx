"use client";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { HistoryEvent } from "@blast/core/web/contracts/account-history.ts";
import { NO_VALUE, shortAddress } from "@blast/core/web/format.ts";
import { CoinRow } from "../../CoinRow.tsx";
import { RowTime } from "../../DataList.tsx";
import { TransactionLink } from "../../TransactionLink.tsx";
import { useExplorerUrl } from "../../use-wallet-explorer.ts";
import { historyFigures } from "./history-figures.ts";

/** What happened, in one word, and its colour: buys and rewards add, sells and sends take away, and what was claimed has its own. */
const SIDES = {
  trade_buy: ["Bought", "up"], trade_sell: ["Sold", "down"], presale_commit: ["Committed", null], presale_claim: ["Claimed", "claim"],
  transfer_in: ["Received", "up"], transfer_out: ["Sent", "down"], reward_paid: ["Reward", "up"],
} as const;

/** One thing the account did. The row opens its coin; the arrow opens the transaction. */
export function HistoryRow({ event, nowMs, icon }: Readonly<{ event: HistoryEvent; nowMs: number; icon?: string | null }>) {
  const [text, tone] = SIDES[event.kind];
  const { value, under } = historyFigures(event);
  const url = useExplorerUrl("tx", event.digest);
  const peer = event.counterparty;
  return <CoinRow
    action={url ? <TransactionLink href={url} label={`View the ${event.symbol} transaction`} /> : null}
    coin={{ type: event.coin_type, symbol: event.symbol, icon }}
    href={coinPagePath(event.coin_type)}
    note={under}
    sub={<><RowTime at={Number(event.timestamp_ms)} now={nowMs} />{peer
      ? <span title={peer}>{event.kind === "transfer_in" ? " · from " : " · to "}{shortAddress(peer, 4, 3)}</span> : null}</>}
    tag={{ text, tone }}
    value={value ?? NO_VALUE}
  />;
}
