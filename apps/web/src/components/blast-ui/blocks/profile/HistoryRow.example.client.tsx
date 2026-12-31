"use client";

import type { HistoryEvent } from "@blast/core/web/contracts/account-history.ts";
import type { ReactNode } from "react";
import { DataList } from "../../DataList.tsx";
import { HistoryRow } from "./HistoryRow.tsx";
import { HISTORY_COLUMNS } from "./tool-tabs.ts";

/** The account's transactions, or their places while they load. */
export const EventList = ({ events, nowMs = 0 }: Readonly<{ events?: readonly HistoryEvent[]; nowMs?: number }>) => <DataList action columns={HISTORY_COLUMNS.transactions}
  items={events ?? []} itemKey={event => event.id} label="Transactions" pending={!events} row={event => <HistoryRow event={event} nowMs={nowMs} />} />;

export const VisitList = ({ tab, rows }: Readonly<{ tab: "coins" | "wallets" | "likes"; rows: readonly ReactNode[] }>) => <DataList columns={HISTORY_COLUMNS[tab]}
  items={rows.map((row, id) => ({ id, row }))} itemKey={({ id }) => String(id)} label="History" row={({ row }) => row} />;
