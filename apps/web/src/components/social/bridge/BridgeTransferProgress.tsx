"use client";

import { useCallback, type RefObject } from "react";

import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { CheckIcon } from "#web/components/blast-ui/Icons.tsx";

import { AmountLine, bridgeReceiptLabel, type QuoteAmount } from "./BridgeQuoteSummary.tsx";
import styles from "./bridge.module.css";

export type BridgeTransferTerms = Readonly<{
  send: QuoteAmount & { chain: string };
  receive: Omit<QuoteAmount, "amount"> & { chain: string; estimated: string | null; floor: string; mayChange: boolean };
  recipient: string;
  sender?: string;
  etaSeconds?: number;
  fee?: string;
}>;

export type BridgeTransfer = Readonly<{ terms: BridgeTransferTerms; hash?: string; seenOnSource?: boolean }>;
type Stage = "wallet" | "source" | "destination" | "done";

export function BridgeTransferProgress({ terms, stage, instruction, received, focusFallback }: Readonly<{
  terms: BridgeTransferTerms;
  stage: Stage;
  instruction?: string | null;
  received?: string | null;
  focusFallback: RefObject<HTMLButtonElement | null>;
}>) {
  const { send, receive, recipient } = terms;
  const walletRowRef = useCallback((row: HTMLDivElement | null) => {
    if (!row) return;
    return () => {
      const doc = row.ownerDocument;
      if (!row.contains(doc.activeElement)) return;
      // Signing and tracking can advance while focus is on Copy.
      queueMicrotask(() => {
        if (doc.activeElement === doc.body) focusFallback.current?.focus({ preventScroll: true });
      });
    };
  }, [focusFallback]);
  const current = (["wallet", "source", "destination", "done"] as const).indexOf(stage);
  const output = stage === "done" ? received : receive.estimated;
  const showReceipt = stage !== "done" && (!receive.mayChange || receive.floor !== output);
  const destinationLabel = stage === "done" ? "Received on" : !output ? "To" : showReceipt ? "Estimated on" : "Est. after fees on";
  const steps = ["Approve in wallet", "Landing on-chain", `Receiving on ${receive.chain}`];
  return (
    <section aria-label="Bridge progress" className={styles.transferProgress}>
      <div className={styles.quoteRoute}>
        <div>
          <div className={styles.quoteLabel}>From {send.chain}</div>
          <AmountLine amount={send.amount} asset={send.asset} />
        </div>
        <span aria-hidden="true" className={styles.quoteArrow}>→</span>
        <div>
          <div className={styles.quoteLabel}>{destinationLabel} {receive.chain}</div>
          <AmountLine amount={output ?? undefined} asset={receive.asset} />
        </div>
      </div>
      <dl className={styles.quoteFacts}>
        {showReceipt ? <div className={styles.receiptFact}>
          <dt>{bridgeReceiptLabel(receive.mayChange)}</dt>
          <dd><AmountLine amount={receive.floor} asset={receive.asset} /></dd>
        </div> : null}
        <div className={styles.walletFact} ref={walletRowRef}>
          <dt>Destination wallet</dt>
          <dd><CopyAddress copyLabel="Copy destination wallet address" value={recipient} /></dd>
        </div>
      </dl>
      <div role="status">
        <ol aria-label="Transfer steps" className={styles.transferSteps}>
          {steps.map((label, index) => (
            <li aria-current={index === current ? "step" : undefined} data-completed={index < current || undefined} key={label}>
              <span aria-hidden="true" className={styles.stepMark}>
                {index < current ? <CheckIcon strokeWidth={2.6} /> : null}
              </span>
              <span>
                {index < current ? <span className="sr-only">Complete. </span> : null}
                {stage === "done" && index === 2 ? `Received on ${receive.chain}` : index === current && instruction ? instruction : label}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
