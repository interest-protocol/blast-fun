import clsx from "clsx";
import type { ReactNode } from "react";

import type { KitExample } from "../../kit/catalog/example.ts";
import styles from "./Airdrop.module.css";
import { AirdropTransactions } from "./AirdropProgress.tsx";
import { runSummary, type AirdropBatchRow } from "./airdrop-status.ts";
import { AirdropSummary } from "./AirdropSummary.tsx";

const PIP = { key: "pip", symbol: "PIP", iconUrl: null, coinType: "0x2::pip::PIP" };
const explorer = (digest: string) => `https://suivision.xyz/txblock/${digest}`;
const DIGEST = "6sFvdSy4ZfbpBceKRuAaig4jFhKtYCN8617UmGkWpFX8";

function rows(phases: readonly AirdropBatchRow["phase"][], last = 500): AirdropBatchRow[] {
  return phases.map((phase, index) => ({
    index,
    recipients: index === phases.length - 1 ? last : 500,
    phase,
    digest: phase === "waiting" || phase === "signing" ? null : DIGEST,
  }));
}

/** The card as the page shows it while sending: the summary's rows, then every transaction behind one tap. */
function Run({ total, batches }: Readonly<{ total: string; batches: AirdropBatchRow[] }>): ReactNode {
  const run = runSummary(batches);
  return (
    <div className={clsx("card", styles.summary)}>
      <AirdropSummary coin={PIP} headline={total} note={run.note} tone={run.tone} progress={run.progress} wallets={run.wallets} transactions={run.transactions} gas={null} />
      <AirdropTransactions rows={batches} urls={batches.map((row) => (row.digest ? explorer(row.digest) : null))} />
    </div>
  );
}

const examples: KitExample[] = [
  { id: "airdrop-progress-running", title: "Progress: approving, sending, waiting", frame: "both",
    render: () => <Run total="174,000 PIP" batches={rows(["sent", "sending", "signing", "waiting"], 240)} /> },
  { id: "airdrop-progress-done", title: "Progress: every wallet paid", frame: "both",
    render: () => <Run total="124,000 PIP" batches={rows(["sent", "sent", "sent"], 240)} /> },
  { id: "airdrop-progress-stuck", title: "Progress: one failed, one not confirmed", frame: "both",
    render: () => <Run total="151,200 PIP" batches={rows(["sent", "failed", "unconfirmed", "waiting"], 12)} /> },
  { id: "airdrop-progress-many", title: "Progress: 20 transactions behind All transactions", frame: "both",
    render: () => <Run total="1,000,000 PIP" batches={rows([...Array<AirdropBatchRow["phase"]>(12).fill("sent"), "sending", "sending", "sending", ...Array<AirdropBatchRow["phase"]>(5).fill("waiting")])} /> },
];
export default examples;
