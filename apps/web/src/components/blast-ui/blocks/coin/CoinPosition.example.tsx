import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinOrdersPlacement, CoinPosition, CoinPositionProvider, CoinPositionSlot } from "./CoinPosition.tsx";
import { OrdersExample } from "./OrdersCard.example.client.tsx";
import type { ComponentProps } from "react";

function position(line: ComponentProps<typeof CoinPosition>["line"], orders = false) {
  return <CoinPositionProvider>
    <CoinPosition line={line} label="Your JOEY position" balance="1,877 JOEY">{line.value}</CoinPosition>
    {orders && <CoinOrdersPlacement><OrdersExample state="open" /></CoinOrdersPlacement>}
    <CoinPositionSlot />
  </CoinPositionProvider>;
}

const examples: KitExample[] = [
  { id: "coin-held", title: "Open gain", frame: "both", render: () => position({ value: "$180", basis: "$120", entry: "$16.2K", pnl: "+$60", percent: "+50%", tone: "up" }) },
  { id: "coin-loss", title: "Open loss", frame: "both", render: () => position({ value: "$90", basis: "$120", entry: "$16.2K", pnl: "−$30", percent: "−25%", tone: "down" }) },
  { id: "coin-with-orders", title: "Position with open orders", frame: "both", render: () => position({ value: "$180", basis: "$120", entry: "$16.2K", pnl: "+$60", percent: "+50%", tone: "up" }, true) },
  { id: "coin-untracked", title: "Unknown cost basis", frame: "both", render: () => position({ value: "$90", basis: null }) },
];

export default examples;
