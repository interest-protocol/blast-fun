import type { ReactNode } from "react";
import { DataList, ListSwitch } from "#web/components/blast-ui/DataList.tsx";

/** What still runs first, what is over last (Jose, 2026-12-23). */
export const ORDER_VIEWS = [{ value: "DCA", label: "DCA" }, { value: "Limit", label: "Limit" }, { value: "past", label: "History" }] as const;
export type OrderView = (typeof ORDER_VIEWS)[number]["value"];
export const ORDER_COLUMNS = { open: ["Coin", "Left · Received"], past: ["Coin", "Received · Spent"] } as const;

/** The orders list with no order in it: still reading, or why it cannot show any. */
export function OrdersFrame({ empty }: Readonly<{ empty?: ReactNode }>) {
  return <DataList action label="Orders" columns={ORDER_COLUMNS.open} empty={empty} items={[]} itemKey={String} pending={!empty} row={() => null}
    search={{ placeholder: "Search orders" }}
    filter={<ListSwitch aria-label="Orders shown" disabled items={ORDER_VIEWS} value="DCA" onValueChange={() => {}} />} />;
}
