"use client";

import { OrdersCard, type OrderRowView } from "./OrdersCard.tsx";

const ROWS: OrderRowView[] = [
  { id: "a", side: "buy", title: "Limit buy", status: "6d left", trigger: "At $10.3K MC", amount: "10\u00a0SUI", refund: "10\u00a0SUI" },
  { id: "b", side: "sell", title: "Limit sell", status: "29d left", trigger: "At $27.4K MC", stop: "Stop\u00a0$9.6K", amount: "1.2M\u00a0JOEY", refund: "1.2M\u00a0JOEY" },
  { id: "c", side: "buy", title: "DCA buy", status: "2 of 5 · next 34m", trigger: "Every 1 hour", amount: "10\u00a0SUI", progress: 40, refund: "6\u00a0SUI" },
];

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 800));

export function OrdersExample({ state }: Readonly<{ state: "loading" | "empty" | "empty-hidden" | "open" | "confirm" | "error" }>) {
  const rows = state === "loading" ? null : state === "empty" || state === "empty-hidden" ? [] : ROWS;
  return <OrdersCard
    rows={rows}
    limitHidden={state === "empty-hidden"}
    initialConfirming={state === "confirm" ? "c" : null}
    error={state === "error" ? "Your orders could not load. They still fill." : null}
    onShowLimit={() => undefined}
    onCancel={wait}
    onNew={() => undefined}
  />;
}
