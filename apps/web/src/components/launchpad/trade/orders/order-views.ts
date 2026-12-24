/** What still runs first, what is over last (Jose, 2026-12-23). */
export const ORDER_VIEWS = [{ value: "DCA", label: "DCA" }, { value: "Limit", label: "Limit" }, { value: "past", label: "History" }] as const;
/** One kind alone: what runs, and what is over. */
export const kindViews = (kind: "DCA" | "Limit") => [{ value: kind, label: "Open" }, { value: "past", label: "Past" }] as const;
export type OrderView = (typeof ORDER_VIEWS)[number]["value"];
export const ORDER_COLUMNS = { open: ["Coin", "Left · Received"], past: ["Coin", "Received · Spent"] } as const;
