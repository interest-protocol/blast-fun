import { groupDigits } from "@blast/core/lib/exact-amount.ts";

import { AmountLine, type QuoteAmount } from "./BridgeQuoteSummary.tsx";
import styles from "./bridge.module.css";

export type BridgeTransferTerms = Readonly<{
  send: QuoteAmount & { chain: string };
  receive: Omit<QuoteAmount, "amount"> & { chain: string; estimated: string | null; floor: string; mayChange: boolean };
  recipient: string;
}>;

export type BridgeTransfer = Readonly<{ terms: BridgeTransferTerms; hash?: string; seenOnSource?: boolean }>;
type Stage = "wallet" | "source" | "destination" | "done";

export function BridgeTransferProgress({ terms, stage, instruction, received }: Readonly<{
  terms: BridgeTransferTerms;
  stage: Stage;
  instruction?: string | null;
  received?: string | null;
}>) {
  const { send, receive, recipient } = terms;
  const current = (["wallet", "source", "destination", "done"] as const).indexOf(stage);
  const output = stage === "done" ? received : receive.estimated;
  const floor = `${groupDigits(receive.floor)} ${receive.asset.symbol}`;
  const steps = ["Approve in wallet", "Landing on-chain", `Receiving ${receive.asset.symbol} on ${receive.chain}`];
  return (
    <section aria-label="Bridge progress" className={styles.transferProgress}>
      <div className={styles.quoteRoute}>
        <div>
          <div className={styles.quoteLabel}>From {send.chain}</div>
          <AmountLine amount={send.amount} asset={send.asset} />
        </div>
        <span aria-hidden="true" className={styles.quoteArrow}>→</span>
        <div>
          <div className={styles.quoteLabel}>{stage === "done" ? "Received on" : "Estimated on"} {receive.chain}</div>
          {output ? <AmountLine amount={output} asset={receive.asset} /> : null}
        </div>
      </div>
      <p className={styles.transferTerms}>
        {receive.mayChange ? "Estimated after fees " : "Minimum received after slippage "}
        <strong>{floor}</strong>. Destination ends in <strong>…{recipient.slice(-4)}</strong>.
      </p>
      <div role="status">
        <ol aria-label="Transfer steps" className={styles.transferSteps}>
          {steps.map((label, index) => (
            <li aria-current={index === current ? "step" : undefined} data-completed={index < current || undefined} key={label}>
              <span>
                {index < current ? <span className="sr-only">Complete. </span> : null}
                {stage === "done" && index === 2 ? `Received on ${receive.chain}` : label}
              </span>
              {index === current && instruction ? <small>{instruction}</small> : null}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
