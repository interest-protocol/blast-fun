import clsx from "clsx";
import type { ReactNode } from "react";

import type { KitExample } from "../../kit/catalog/example.ts";
import styles from "./Airdrop.module.css";
import type { AirdropBatchRow } from "./AirdropProgress.tsx";
import { AirdropProgressExample } from "./AirdropProgress.example.client.tsx";

const DIGEST = "6sFvdSy4ZfbpBceKRuAaig4jFhKtYCN8617UmGkWpFX8";

function rows(phases: readonly AirdropBatchRow["phase"][], last = 500): AirdropBatchRow[] {
  return phases.map((phase, index) => ({
    index,
    recipients: index === phases.length - 1 ? last : 500,
    phase,
    digest: phase === "waiting" || phase === "signing" ? null : DIGEST,
  }));
}

const Card = ({ children }: Readonly<{ children: ReactNode }>) => <div className={clsx("card", styles.summary)}>{children}</div>;

const examples: KitExample[] = [
  { id: "airdrop-progress-running", title: "Progress: approving, sending, waiting", frame: "both",
    render: () => <Card><AirdropProgressExample sent="50,000 PIP" total="174,000 PIP" rows={rows(["sent", "sending", "signing", "waiting"], 240)} /></Card> },
  { id: "airdrop-progress-done", title: "Progress: every wallet paid", frame: "both",
    render: () => <Card><AirdropProgressExample sent="124,000 PIP" total="124,000 PIP" rows={rows(["sent", "sent", "sent"], 240)} /></Card> },
  { id: "airdrop-progress-stuck", title: "Progress: one failed, one not confirmed", frame: "both",
    render: () => <Card><AirdropProgressExample sent="50,000 PIP" total="151,200 PIP" rows={rows(["sent", "failed", "unconfirmed", "waiting"], 12)} /></Card> },
  { id: "airdrop-progress-many", title: "Progress: 20 transactions, the rest behind All transactions", frame: "both",
    render: () => <Card><AirdropProgressExample sent="600,000 PIP" total="1,000,000 PIP" rows={rows([...Array<AirdropBatchRow["phase"]>(12).fill("sent"), "sending", "sending", "signing", ...Array<AirdropBatchRow["phase"]>(5).fill("waiting")])} /></Card> },
];
export default examples;
