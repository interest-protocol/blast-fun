"use client";

import { useCallback, useEffect, useRef } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import type { WalletCoinView } from "../coins/coin-model";
import type { OpenPresale } from "../coins/pay-route";
import { presaleCoinView } from "../coins/swap-client";
import { useCommitKit } from "../feed-ui/shell-bridge";
import { presaleDetailQuery } from "../queries";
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
export function PresaleForm({ coin, sale, payCoin, draft, onDraftChange, active, place = "window", onClose, closes = true, onChangeCoin, onPendingChange }: Readonly<{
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
  /** The coin itself can be changed from the form. Left out where the window's own head does that. */
  onChangeCoin?: () => void;
  onPendingChange?: (pending: boolean) => void;
}>) {
  const kit = useCommitKit();
  const onRefusal = useLastingRefusal(sale.presaleId);
  if (kit === null) return <PresalePageLink onClose={onClose} sale={sale} />;
  return <InlineCommit
    fallback={<CommitFormLoading coin={coin} onChangeCoin={onChangeCoin} payCoin={draft?.paymentCoin ?? payCoin} place={place} quoteCoin={sale.quoteSymbol} quoteType={sale.quoteType} />}
    key={sale.presaleId}
    kit={kit}
    presaleId={sale.presaleId}
    purchase={{ active, draft, initialPayCoin: payCoin.coinType, initialPaymentCoin: payCoin, onChangeCoin, onConfirmed: closes ? onClose : undefined, onDetails: onClose, onDraftChange, onPendingChange, onRefusal, place }}
  />;
}

/** When the coin starts trading, the ordinary form takes this one's place. What this one said about a buy that did not go in then stays readable in a toast. */
function useLastingRefusal(presaleId: string): (words: string | null) => void {
  const toast = useToast();
  const queries = useAppQueryClient();
  const refusal = useRef<string | null>(null);
  useEffect(() => () => {
    const live = presaleCoinView(queries.getQueryData(presaleDetailQuery(presaleId).queryKey), presaleId);
    if (refusal.current !== null && live?.presale?.trading) toast(refusal.current, { tone: "error" });
    refusal.current = null;
  }, [presaleId, queries, toast]);
  return useCallback((words) => { refusal.current = words; }, []);
}
