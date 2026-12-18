"use client";

import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { TickerText } from "#web/components/blast-ui/Ticker.tsx";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { paymentNumber } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import type { LaunchRecovered, LaunchRefund } from "@blast/core/web/contracts/launch.ts";
import { shortAddress, shortCoinType } from "@blast/core/web/format.ts";

import { launchAmount, quoteLabel } from "./launch-format";
import { dismissLaunchRefund, launchRecoveryNotices, launchRefundNotice, type LaunchRecoveryNotice, type LaunchState } from "./launch-store";
import { lcx } from "./lcx";
import { COIN_STAYS_ADVICE } from "./launch-review-model";

/** An amount and its unit never wrap apart. */
const NBSP = "\u00a0";
const coinName = (symbol: string) => (symbol ? `$${symbol}` : "Your coin");
const tickers = (symbol: string) => (symbol ? [`$${symbol}`] : []);

/** The refund's figures: how much came back, and to which wallet when the server names it. */
export function refundNoticeText(refund: LaunchRefund): string {
  const to = refund.recipient ? ` to ${shortAddress(refund.recipient)}` : "";
  return `Publishing failed. ${paymentNumber(BigInt(refund.fee_mist), 9)}${NBSP}SUI refunded${to}`;
}

/**
 * The published screen's line for a launch an earlier approval created. Both
 * first buys come from the recovery, never from the draft, so the sentence
 * holds whether or not the server has restored the draft's own first buy.
 */
export function recoveredLaunchText(symbol: string, quoteType: string, recovered: LaunchRecovered): string {
  const head = `${coinName(symbol)} launched from an earlier approval.`;
  const buy = recovered.first_buy;
  if (!buy) return head;
  const amount = (value: number) => (value > 0 ? `${launchAmount(value)}${NBSP}${quoteLabel(quoteType)}` : "no first buy");
  const executed = buy.executed > 0 ? `First buy ${amount(buy.executed)}` : "No first buy";
  if (buy.requested === buy.executed) return `${head} ${executed}.`;
  return `${head} ${executed}; your later change to ${amount(buy.requested)} did not apply.`;
}

export function recoveryNoticeText(notice: LaunchRecoveryNotice): string {
  if (!notice.adopted) {
    const what = notice.kind === "coin" ? "A coin from an earlier approval was published" : "A launch from an earlier approval was created";
    return `${what}: ${shortCoinType(notice.coinType)}. Contact support.`;
  }
  if (notice.kind === "launch") return `${coinName(notice.symbol)} launched from an earlier approval.`;
  return `${coinName(notice.symbol)} was published after you reset. ${COIN_STAYS_ADVICE}`;
}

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
      </div>
    );
  }
  if (notice.kind === "launch") {
    return (
      <div className={lcx("lc-way-out")} role="status">
        {text}
        {notice.launchId ? <KitButtonLink href={`/coin/${notice.launchId}`} size="md" variant="default">Open coin page</KitButtonLink> : null}
      </div>
    );
  }
  return (
    <div className={lcx("lc-way-out")} role="status">
      {text}
      <KitButton onClick={() => onFinish(notice.draftId)} size="md" variant="default">Finish launch</KitButton>
    </div>
  );
}
