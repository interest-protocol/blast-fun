import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinOrdersPlacement, CoinPosition, CoinPositionPlacement, CoinPositionProvider, CoinPositionSlot } from "./CoinPosition.tsx";
import { NEVER_BOUGHT } from "./holder-line.ts";
import { OrdersExample } from "./OrdersCard.example.client.tsx";
import type { ComponentProps } from "react";

function position(line: ComponentProps<typeof CoinPosition>["line"], orders = false, balance = "1,877 JOEY", unknownCost?: string, pending = false, received?: string) {
  return <CoinPositionProvider>
    <CoinPositionPlacement>
      <CoinPosition line={line} label="Your JOEY position" balance={line ? balance : undefined} unknownCost={unknownCost} received={received} pending={pending}>{line?.value}</CoinPosition>
    </CoinPositionPlacement>
    {orders && <CoinOrdersPlacement><OrdersExample state="open" /></CoinOrdersPlacement>}
    <CoinPositionSlot />
  </CoinPositionProvider>;
}

const examples: KitExample[] = [
  { id: "coin-held", title: "Open gain", frame: "both", render: () => position({ value: "$180", basis: "$120", entry: "$16.2K", pnl: "+$60", percent: "+50.0%", tone: "up" }) },
  { id: "coin-loss", title: "Open loss", frame: "both", render: () => position({ value: "$90", basis: "$120", entry: "$16.2K", pnl: "−$30", percent: "−25.0%", tone: "down" }) },
  { id: "coin-with-orders", title: "Position with open orders", frame: "both", render: () => position({ value: "$180", basis: "$120", entry: "$16.2K", pnl: "+$60", percent: "+50.0%", tone: "up" }, true) },
  { id: "coin-untracked", title: "Unknown cost basis", frame: "both", render: () => position({ value: "$90", basis: null }) },
  { id: "coin-transfer", title: "Every token received", frame: "both", render: () => position({ value: "$90", basis: null }, false, "1,877 JOEY", NEVER_BOUGHT) },
  { id: "coin-received-part", title: "Part of the tokens received", frame: "both", render: () => position({ value: "$240", basis: "$120", entry: "$16.2K", pnl: "+$60", percent: "+50.0%", tone: "up" }, false, "2,502 JOEY", undefined, false, "625 JOEY") },
  { id: "coin-reading", title: "Cost still being read", frame: "both", render: () => position({ value: "$90", basis: null }, false, "1,877 JOEY", undefined, true) },
  { id: "coin-rereading", title: "Balance read again after a trade", frame: "both", render: () => position(null) },
  { id: "coin-wallets", title: "Held across two wallets", frame: "both", render: () => position({ value: "$180", basis: "$120", entry: "$16.2K", pnl: "+$60", percent: "+50.0%", tone: "up" }, false, "6.03M JOEY · 2 wallets") },
];

export default examples;
