"use client";

import { OrdersCard, type OrderRowView } from "./OrdersCard.tsx";

const NB = "\u00a0";

const ROWS: OrderRowView[] = [
  {
    id: "a", side: "buy", verb: "Buy", title: `at $10.3K${NB}MC`, status: "−25% · 6d left",
    amount: `10${NB}SUI`, facts: [{ label: "You get at least", value: `1.4M${NB}JOEY` }, { label: "Expires", value: "Dec 24" }, { label: "Placed", value: "Dec 17" }],
    refund: `10${NB}SUI`, name: "limit buy",
  },
  {
    id: "b", side: "sell", verb: "Sell", title: `at $27.4K${NB}MC`, status: "+101% · 29d left",
    amount: `1.2M${NB}JOEY`,
    facts: [{ label: "You get at least", value: `16.4${NB}SUI` }, { label: "Stop loss", value: `Sells at $9.6K${NB}MC` }, { label: "Expires", value: "Jan 16" }, { label: "Placed", value: "Dec 17" }],
    refund: `1.2M${NB}JOEY`, name: "limit sell",
  },
  {
    id: "c", side: "buy", verb: "DCA buy", title: "2 of 5 done", status: "Every hour · next in 34m",
    amount: `10${NB}SUI`, amountNote: `6${NB}SUI left`,
    facts: [{ label: "Each buy", value: `2${NB}SUI` }, { label: "Spent so far", value: `4${NB}SUI` }, { label: "Last one", value: "about Dec 17, 6:20 PM" }],
    refund: `6${NB}SUI`, name: "DCA buy",
  },
];

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 800));

export function OrdersExample({ state }: Readonly<{ state: "loading" | "empty" | "empty-hidden" | "open" | "detail" | "confirm" | "error" }>) {
  const rows = state === "loading" ? null : state === "empty" || state === "empty-hidden" ? [] : ROWS;
  return <OrdersCard
    rows={rows}
    limitHidden={state === "empty-hidden"}
    initialOpen={state === "detail" ? "b" : state === "confirm" ? "c" : null}
    initialConfirming={state === "confirm"}
    error={state === "error" ? "Your orders could not load. They still fill." : null}
    onShowLimit={() => undefined}
    onCancel={wait}
    onNew={() => undefined}
  />;
}
