import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { OrdersExample } from "./OrdersCard.example.client.tsx";

const examples: KitExample[] = [
  { id: "orders-loading", title: "Reading orders", frame: "both", render: () => <OrdersExample state="loading" /> },
  { id: "orders-empty", title: "No open orders", frame: "both", render: () => <OrdersExample state="empty" /> },
  { id: "orders-empty-unsigned", title: "No DCA, limit orders not read yet", frame: "both", render: () => <OrdersExample state="empty-hidden" /> },
  { id: "orders-open", title: "Three open orders", frame: "both", render: () => <OrdersExample state="open" /> },
  { id: "orders-detail", title: "One order open", frame: "both", render: () => <OrdersExample state="detail" /> },
  { id: "orders-cancel", title: "Confirming a cancel", frame: "both", render: () => <OrdersExample state="confirm" /> },
  { id: "orders-error", title: "Orders could not load", frame: "both", render: () => <OrdersExample state="error" /> },
];

export default examples;
