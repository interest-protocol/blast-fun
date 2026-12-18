import clsx from "clsx";
import type { ReactNode } from "react";

import type { KitExample } from "../../kit/catalog/example.ts";
import styles from "./Airdrop.module.css";
import { AirdropSummary } from "./AirdropSummary.tsx";

const Card = ({ children }: Readonly<{ children: ReactNode }>) => <div className={clsx("card", styles.summary)}>{children}</div>;

const examples: KitExample[] = [
  { id: "airdrop-summary-empty", title: "Summary before a coin or list", frame: "both",
    render: () => <Card><AirdropSummary total={null} wallets={0} gas={null} transactions={0} /></Card> },
  { id: "airdrop-summary-estimating", title: "Summary: gas being estimated", frame: "both",
    render: () => <Card><AirdropSummary total="124,000 PIP" wallets={1_240} gas="Estimating" transactions={3} /></Card> },
  { id: "airdrop-summary-ready", title: "Summary: 1,240 wallets, approvals in an external wallet", frame: "both",
    render: () => <Card><AirdropSummary total="124,000 PIP" wallets={1_240} gas="up to 0.4213 SUI" transactions={3} approvals={3} /></Card> },
  { id: "airdrop-summary-short", title: "Summary: the wallet holds less than the total", frame: "both",
    render: () => <Card><AirdropSummary total="124,000 PIP" wallets={1_240} gas="up to 0.4213 SUI" shortfall="You have 40,000 PIP, 84,000 short" transactions={3} /></Card> },
  { id: "airdrop-summary-long", title: "Summary: a long total and symbol", frame: "both",
    render: () => <Card><AirdropSummary total="98,765,432,109.87654321 SUIPUMPMAXI" wallets={10_000} gas="up to 2.81 SUI" transactions={20} /></Card> },
];
export default examples;
