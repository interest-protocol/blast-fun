"use client";

import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { TickerText } from "#web/components/blast-ui/Ticker.tsx";
import { TransactionButton } from "#web/components/blast-ui/TransactionLink.tsx";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { shortAddress } from "@blast/core/web/format.ts";

import { recoveryNoticeText, refundNoticeText } from "./launch-recovery-text";
import { dismissLaunchRefund, launchRecoveryNotices, launchRefundNotice, type LaunchRecoveryNotice, type LaunchState } from "./launch-store";
import { lcx } from "./lcx";

const tickers = (symbol: string) => (symbol ? [`$${symbol}`] : []);

/** Replaces "Start a new draft" once the server unwinds a refunded publication: the draft is editable again. */
export function LaunchRefundNotice({ state }: Readonly<{ state: LaunchState }>) {
  const refund = launchRefundNotice(state);
  const tx = useExplorerUrl("tx", refund?.refund_digest);
  if (!refund) return null;
  const digest = shortAddress(refund.refund_digest, 3, 3);
  return (
    <div className={lcx("lc-way-out")} role="status">
      <p>
        {refundNoticeText(refund)} · tx {tx ? (
          <a href={tx} rel="noopener noreferrer" target="_blank">{digest}<span className="sr-only"> (refund on the explorer, opens in a new tab)</span></a>
        ) : digest}. You can edit and launch again.
      </p>
      <KitButton onClick={() => dismissLaunchRefund(refund.refund_digest)} size="sm" variant="text">Dismiss</KitButton>
    </div>
  );
}

/**
 * Coins an earlier approval published, and launches it created, after the creator moved
 * on. A coin put back after a reset is finished from Review; one that was not
 * attached is support's, named with its transaction. Ruling 10: none of these
 * can be dismissed.
 */
export function LaunchRecoveryNotices({ state, onFinish }: Readonly<{ state: LaunchState; onFinish: (draftId: string) => void }>) {
  const notices = launchRecoveryNotices(state);
  return <>{notices.map((notice) => <RecoveryNotice key={notice.digest} notice={notice} onFinish={onFinish} />)}</>;
}

function RecoveryNotice({ notice, onFinish }: Readonly<{ notice: LaunchRecoveryNotice; onFinish: (draftId: string) => void }>) {
  const text = <p><TickerText symbols={tickers(notice.symbol)} text={recoveryNoticeText(notice)} /></p>;
  if (!notice.adopted) {
    return (
      <div className={lcx("lc-way-out")} role="status">
        {text}
        <CopyAddress copyLabel="Copy transaction digest" label="Transaction" value={notice.digest} />
        <TransactionButton digest={notice.digest} size="md" />
      </div>
    );
  }
  if (notice.kind === "launch") {
    return (
      <div className={lcx("lc-way-out")} role="status">
        {text}
        <div className={lcx("lc-way-out-actions")}>
          {notice.launchId ? <KitButtonLink href={`/coin/${notice.launchId}`} size="md" variant="default">Open coin page</KitButtonLink> : null}
          <TransactionButton digest={notice.digest} size="md" />
        </div>
      </div>
    );
  }
  return (
    <div className={lcx("lc-way-out")} role="status">
      {text}
      <div className={lcx("lc-way-out-actions")}>
        <KitButton onClick={() => onFinish(notice.draftId)} size="md" variant="default">Finish launch</KitButton>
        <TransactionButton digest={notice.digest} size="md" />
      </div>
    </div>
  );
}
