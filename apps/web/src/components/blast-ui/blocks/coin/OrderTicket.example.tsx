import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { OrderTicketExample } from "./OrderTicket.example.client.tsx";

const examples: KitExample[] = [
  { id: "order-empty", title: "Nothing typed yet", frame: "both", render: () => <OrderTicketExample story="empty" /> },
  { id: "order-limit-buy", title: "Limit buy at a market cap", frame: "both", render: () => <OrderTicketExample story="limit-buy" /> },
  { id: "order-limit-swap", title: "Limit buy paid with another coin", frame: "both", render: () => <OrderTicketExample story="limit-swap" /> },
  { id: "order-limit-sell", title: "Limit sell with a stop loss", frame: "both", render: () => <OrderTicketExample story="limit-sell" /> },
  { id: "order-dca", title: "DCA buy", frame: "both", render: () => <OrderTicketExample story="dca" /> },
  { id: "order-dca-sell", title: "DCA sell", frame: "both", render: () => <OrderTicketExample story="dca-sell" /> },
  { id: "order-dca-recipient", title: "DCA to a wallet still to type", frame: "both", render: () => <OrderTicketExample story="dca-recipient" /> },
  { id: "order-signed-out", title: "Signed out", frame: "both", render: () => <OrderTicketExample story="signed-out" /> },
  { id: "order-problem", title: "Under the $5 minimum", frame: "both", render: () => <OrderTicketExample story="problem" /> },
  { id: "order-short", title: "Too little for the minimum", frame: "both", render: () => <OrderTicketExample story="short" /> },
  { id: "order-signing", title: "Waiting for the wallet", frame: "both", render: () => <OrderTicketExample story="signing" /> },
  { id: "order-failure", title: "Declined in the wallet", frame: "both", render: () => <OrderTicketExample story="failure" /> },
  { id: "order-docked", title: "Phone sheet, action docked", frame: "phone", render: () => <OrderTicketExample story="docked" /> },
];

export default examples;
