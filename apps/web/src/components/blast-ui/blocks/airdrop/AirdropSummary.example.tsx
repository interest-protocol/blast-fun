import clsx from "clsx";
import type { ReactNode } from "react";

import type { KitExample } from "../../kit/catalog/example.ts";
import { SkeletonLine } from "../../Skeleton.tsx";
import styles from "./Airdrop.module.css";
import { AirdropSummary } from "./AirdropSummary.tsx";

const PIP = { key: "pip", symbol: "PIP", iconUrl: null, coinType: "0x2::pip::PIP" };
const Card = ({ children }: Readonly<{ children: ReactNode }>) => <div className={clsx("card", styles.summary)}>{children}</div>;

const examples: KitExample[] = [
  { id: "airdrop-summary-empty", title: "Summary before a coin or list", frame: "both",
    render: () => <Card><AirdropSummary headline="Nothing to send yet" note="Sent straight to every wallet" tone="muted" wallets={null} transactions={null} gas={null} /></Card> },
  { id: "airdrop-summary-estimating", title: "Summary: gas being estimated", frame: "both",
    render: () => <Card><AirdropSummary coin={PIP} headline="124,000 PIP" note="Sent straight to every wallet" wallets="1,240" transactions="3" gas={<SkeletonLine label="Estimating gas" />} /></Card> },
  { id: "airdrop-summary-ready", title: "Summary: 1,240 wallets, approvals in an external wallet", frame: "both",
    render: () => <Card><AirdropSummary coin={PIP} headline="124,000 PIP" note="Sent straight to every wallet" wallets="1,240" transactions="3" approvals={3} gas="up to 0.4213 SUI" /></Card> },
  { id: "airdrop-summary-short", title: "Summary: the wallet holds less than the total", frame: "both",
    render: () => <Card><AirdropSummary coin={PIP} headline="124,000 PIP" note="You have 40,000 PIP, 84,000 short" tone="warn" wallets="1,240" transactions="3" gas="up to 0.4213 SUI" /></Card> },
  { id: "airdrop-summary-failed", title: "Summary: a transaction failed while sending", frame: "both",
    render: () => <Card><AirdropSummary coin={PIP} headline="124,000 PIP" note="1 transaction failed" tone="down" progress={40} wallets="500 of 1,240" transactions="1 of 3" gas={null} /></Card> },
  { id: "airdrop-summary-done", title: "Summary: every wallet paid", frame: "both",
    render: () => <Card><AirdropSummary coin={PIP} headline="124,000 PIP" note="Sent to 1,240 wallets" tone="done" progress={100} wallets="1,240" transactions="3" gas={null} /></Card> },
  { id: "airdrop-summary-long", title: "Summary: a long total and symbol", frame: "both",
    render: () => <Card><AirdropSummary coin={{ ...PIP, symbol: "SUIPUMPMAXI" }} headline="98,765,432,109.87654321 SUIPUMPMAXI" note="Sent straight to every wallet" wallets="10,000" transactions="20" gas="up to 2.81 SUI" /></Card> },
];
export default examples;
