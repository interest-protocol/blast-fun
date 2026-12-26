import type { ReactNode } from "react";
import { DataList, ListSwitch } from "#web/components/blast-ui/DataList.tsx";
import { ORDER_COLUMNS, ORDER_VIEWS } from "./order-views.ts";

/** The orders list with no order in it: still reading, or why it cannot show any. */
export function OrdersFrame({ empty }: Readonly<{ empty?: ReactNode }>) {
  return <DataList action label="Orders" columns={ORDER_COLUMNS.open} empty={empty} items={[]} itemKey={String} pending={!empty} nothing row={() => null}
    search={{ placeholder: "Search orders" }}
    filter={<ListSwitch aria-label="Orders shown" disabled items={ORDER_VIEWS} value="DCA" onValueChange={() => {}} />} />;
}
