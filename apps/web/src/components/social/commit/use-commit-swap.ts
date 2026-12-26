"use client";
import { parseAtoms } from "#web/components/social/trade/trade-ticket.ts";

import { useCallback } from "react";

import type { WalletCoinView } from "../coins/coin-model";
import { tradeQuoteReader, type TradeQuoteRequester } from "../trades/trades-client.ts";
import { canTrade } from "../coins/swap-model";
import { requestTradeQuote } from "../trades/trades-client";
import { paymentRequest } from "./commit-payment";
import { paymentStatus } from "./payment-status";
import { useSocialViewer } from "../SignInGate";
import { useTradeQuoteQuery, type TradeQuoteTimers } from "../trade/trade-quote-query";

/** The normal swap quote engine also previews the payment leg of a presale purchase. */
export function useCommitSwap(coin: WalletCoinView | null, quoteCoin: WalletCoinView, typed: string, held: boolean, active: boolean, requester?: TradeQuoteRequester, scope = "", timers?: TradeQuoteTimers) {
  const session = useSocialViewer();
  const getAccessToken = session.getAccessToken;
  const read = useCallback((body: Parameters<typeof requestTradeQuote>[1], signal: AbortSignal) =>
    requestTradeQuote({ getAccessToken: getAccessToken ?? (async () => null), signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) }, body), [getAccessToken]);
  const atoms = coin ? parseAtoms(typed, coin.decimals) : null;
  const request = coin && active && canTrade(coin) ? paymentRequest(coin, quoteCoin, atoms) : null;
  const snapshot = useTradeQuoteQuery({ read: tradeQuoteReader(requester ?? read), request, held, ...(timers ? { timers } : {}), scope });
  const { nowMs } = snapshot;
  const refresh = () => snapshot.refresh({ cancel: true });
  const state = active && coin && !canTrade(coin) ? "unsupported" : paymentStatus(snapshot, request, nowMs, held);
  // An answer that is not for this amount and coin has no figure to show.
  const quote = state === "temporary-error" ? null : snapshot.quote;
  return { quote, ready: state === "ready", atoms, state, refresh, loading: snapshot.loading };
}
