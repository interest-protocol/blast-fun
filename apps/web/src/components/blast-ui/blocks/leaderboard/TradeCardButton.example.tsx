import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { TradeCardButton } from "./TradeCardButton.tsx";
import { accountSale } from "./example-board.ts";

const examples: KitExample[] = [{
  id: "profile-trade-card-button",
  title: "Download a public trade",
  frame: "both",
  render: () => <TradeCardButton t={accountSale} p={{
    callsign: "mira", avatarUrl: "/blast-ui/coins/v1-helmet.jpg", wallet: null, rank: 0, pnlUsd: null,
  }} />,
}];

export default examples;
