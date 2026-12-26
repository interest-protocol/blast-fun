"use client";

import type { WalletCoinView } from "../coins/coin-model";
import type { OpenPresale } from "../coins/pay-route";
import { useCommitKit } from "../feed-ui/shell-bridge";
import type { CommitPlace } from "./commit-place.tsx";
import { CommitFormLoading } from "./CommitFormParts";
import type { CommitDraft } from "./CommitPanel";
import { InlineCommit } from "./InlineCommit";
import { PresalePageLink } from "./PresalePageLink";

/**
 * Buying a coin that is still in presale, wherever a coin can be bought: the coin window, Swap, a trade page. It has
 * no market yet, so none of them quotes it; they draw this in place of their own form. Once the coin trades,
 * `presaleOf` answers null and the ordinary form is back.
 */
export function PresaleForm({ coin, sale, payCoin, draft, onDraftChange, active, place = "window", onClose, closes = true, inSheet = false, onChangeCoin, onPendingChange }: Readonly<{
  coin: WalletCoinView;
  sale: OpenPresale;
  payCoin: WalletCoinView;
  draft?: CommitDraft;
  onDraftChange: (draft: CommitDraft) => void;
  /** The window around the form is open. */
  active: boolean;
  place?: CommitPlace;
  onClose: () => void;
  /** Whether a confirmed commitment closes what is around the form. A form that is part of a page stays. */
  closes?: boolean;
  /** The form stands in a sheet, which covers the wallet: Deposit closes it first. */
  inSheet?: boolean;
  /** The coin itself can be changed from the form. Left out where the window's own head does that. */
  onChangeCoin?: () => void;
  onPendingChange?: (pending: boolean) => void;
}>) {
  const kit = useCommitKit();
  if (kit === null) return <PresalePageLink onClose={onClose} sale={sale} />;
  return <InlineCommit
    fallback={<CommitFormLoading coin={coin} onChangeCoin={onChangeCoin} payCoin={draft?.paymentCoin ?? payCoin} place={place} quoteCoin={sale.quoteSymbol} quoteType={sale.quoteType} />}
    key={sale.presaleId}
    kit={kit}
    presaleId={sale.presaleId}
    purchase={{ active, coin, draft, initialPayCoin: payCoin.coinType, initialPaymentCoin: payCoin, onChangeCoin, onConfirmed: closes ? onClose : undefined, onDeposit: inSheet ? () => { onClose(); kit.deposit(); } : undefined, onDetails: onClose, onDraftChange, onPendingChange, place }}
  />;
}
