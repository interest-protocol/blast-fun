"use client";

import type { HistoryEvent } from "@blast/core/web/contracts/account-history.ts";
import type { ReactNode } from "react";
import { DataList } from "../../DataList.tsx";
import { HistoryRow } from "./HistoryRow.tsx";
import { HISTORY_COLUMNS } from "./tool-tabs.ts";

/** Catalog only: the transactions list, read an hour after its first event. */
export function ExampleEvents({ events, pending }: Readonly<{ events: readonly HistoryEvent[]; pending?: boolean }>) {
  const now = Number(events[0]?.timestamp_ms ?? 0) + 3_600_000;
  return <DataList action columns={HISTORY_COLUMNS.transactions} items={events} itemKey={event => event.id} label="Transactions" pending={pending}
    row={event => <HistoryRow event={event} nowMs={now} />} />;
}

/** Catalog only: another History tab with rows already drawn. */
export function ExampleRows({ tab, rows }: Readonly<{ tab: "coins" | "wallets" | "likes"; rows: readonly ReactNode[] }>) {
  return <DataList columns={HISTORY_COLUMNS[tab]} items={rows.map((row, id) => ({ id, row }))}
    itemKey={({ id }) => String(id)} label="History" row={({ row }) => row} />;
}
