import { paymentNumber } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import type { LaunchRecovered, LaunchRefund } from "@blast/core/web/contracts/launch.ts";
import { shortAddress, shortCoinType } from "@blast/core/web/format.ts";

import { launchAmount, quoteLabel } from "./launch-format";
import { COIN_STAYS_ADVICE } from "./launch-review-model";
import type { LaunchRecoveryNotice } from "./launch-store";

/** An amount and its unit never wrap apart. */
const NBSP = "\u00a0";
const coinName = (symbol: string) => (symbol ? `$${symbol}` : "Your coin");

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
