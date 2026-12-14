import type { ReactNode } from "react";
import type { KitExample } from "../../kit/catalog/example.ts";
import { kitSlots } from "../../kit/board-slots.ts";
import { PayMark } from "../trade/PayMark.tsx";
import { LaunchOverview } from "./LaunchOverview.tsx";
import styles from "./LaunchOverview.example.module.css";

function frame(children: ReactNode) {
  return <div className={kitSlots.card + " " + styles.frame}>{children}</div>;
}

function amount(value: string, pay: "sui" | "usdc" = "sui") {
  return <span title={value + " " + pay.toUpperCase()}>{value} <PayMark pay={pay} size={16} /></span>;
}

const examples: KitExample[] = [
  {
    id: "launch-overview", title: "SUI launch", frame: "both",
    render: () => frame(<LaunchOverview opening={amount("2.2K")} graduation={amount("32.9K")} required={amount("2")} />),
  },
  {
    id: "launch-overview-loading", title: "Loading settings", frame: "both",
    render: () => frame(<LaunchOverview loading />),
  },
  {
    id: "launch-overview-unavailable", title: "Waiting for valid figures", frame: "both",
    render: () => frame(<LaunchOverview opening="—" graduation="—" required="—" />),
  },
  {
    id: "launch-overview-paid", title: "Already paid", frame: "both",
    render: () => frame(<LaunchOverview opening={amount("2.2K")} graduation={amount("32.9K")} required="Paid" />),
  },
  {
    id: "launch-overview-minimum", title: "Minimum plus gas", frame: "both",
    render: () => frame(<LaunchOverview opening={amount("2.2K")} graduation={amount("32.9K")} required={<>{amount("3")} + gas</>} />),
  },
  {
    id: "launch-overview-separate", title: "Separate first buy and gas", frame: "both",
    render: () => frame(<LaunchOverview opening={amount("123.45K", "usdc")} graduation={amount("987.65K", "usdc")}
      required={<>{amount("2")} + {amount("1,234.56", "usdc")}</>} />),
  },
];

export default examples;
