import type { AirdropNoteTone } from "./AirdropSummary.tsx";

export type AirdropBatchPhase = "waiting" | "signing" | "sending" | "sent" | "failed" | "unconfirmed";

export type AirdropBatchRow = Readonly<{
  index: number;
  recipients: number;
  phase: AirdropBatchPhase;
  digest: string | null;
}>;

const count = (value: number) => value.toLocaleString("en-US");

/**
 * A running or finished airdrop in the card's own rows: the line under the headline says what
 * needs the trader first (a wallet approval, a failure, an unconfirmed batch), else how many
 * wallets are paid; the track and the facts count wallets paid and transactions sent.
 */
export function runSummary(rows: readonly AirdropBatchRow[]): Readonly<{ note: string; tone: AirdropNoteTone; progress: number; wallets: string; transactions: string }> {
  const wallets = rows.reduce((sum, row) => sum + row.recipients, 0);
  const paid = rows.reduce((sum, row) => sum + (row.phase === "sent" ? row.recipients : 0), 0);
  const sent = rows.filter((row) => row.phase === "sent").length;
  const approving = rows.find((row) => row.phase === "signing");
  const failed = rows.filter((row) => row.phase === "failed").length;
  const unconfirmed = rows.filter((row) => row.phase === "unconfirmed").length;
  const figures = {
    progress: wallets ? (paid / wallets) * 100 : 0,
    wallets: paid === wallets ? count(wallets) : `${count(paid)} of ${count(wallets)}`,
    transactions: sent === rows.length ? count(rows.length) : `${count(sent)} of ${count(rows.length)}`,
  };
  if (approving) return { ...figures, note: rows.length > 1 ? `Approve transaction ${count(approving.index + 1)} in your wallet` : "Approve it in your wallet", tone: "warn" };
  if (failed) return { ...figures, note: `${count(failed)} ${failed === 1 ? "transaction" : "transactions"} failed`, tone: "down" };
  if (unconfirmed) return { ...figures, note: `${count(unconfirmed)} not confirmed yet`, tone: "warn" };
  if (paid === wallets) return { ...figures, note: `Sent to ${count(wallets)} ${wallets === 1 ? "wallet" : "wallets"}`, tone: "done" };
  return { ...figures, note: `${count(paid)} of ${count(wallets)} wallets paid`, tone: "muted" };
}

