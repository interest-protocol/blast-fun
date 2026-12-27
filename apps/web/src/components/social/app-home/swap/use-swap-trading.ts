"use client";

/*
 * The trading capabilities the V1 swap controller needs, built as `CoinsHost` builds them: the
 * quote route, the browser route finder for estimates, the coins route for search, and the one trade
 * path (`useTradeKit().send`). The wallet's address comes from the identity read, only while the
 * dialog is open.
 */
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import { diagnosticMessage } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import type { WalletCoinView } from "../../coins/coin-model.ts";
import type { CoinSheetTrading, TradeAsk, TradeOutcome } from "../../coins/SwapForm.tsx";
import { fetchListedTradeCoins } from "../../coins/swap-client.ts";
import { swapWalletFeeOf, tradableCoinView, type SwapWalletFee } from "../../coins/swap-model.ts";
import { useTradeKit } from "../../feed-ui/shell-bridge.tsx";
import { walletIdentityQuery, walletIdentityScope } from "../../queries.ts";
import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import { findBrowserRoute } from "../../trade/trade-estimate.ts";
import { keepLateSwap } from "../../trade/late-swaps.ts";
import { LOST_ANSWER_MS } from "../../trade/trade-settlement.ts";
import { requestTradeQuote } from "../../trades/trades-client.ts";

const WALLET_NOT_READY = "Your Blast wallet is not ready. Reload and try again.";

/** A trade the dialog sent: its coins, and the swap's ask when it went through the swap (a curve trade has none). */
export type SwapTradeEnd = Readonly<{ status: "traded" | "pending"; inCoin: WalletCoinView; outCoin: WalletCoinView; ask?: TradeAsk; /** See `SwapPair`. */ onCurve?: string }>;

export function useSwapTrading(active: boolean, onEnd: (end: SwapTradeEnd) => void): Readonly<{ trading: CoinSheetTrading; walletFee: SwapWalletFee }> {
  const viewer = useSocialViewer();
  const signIn = useOpenSignIn();
  const tradeKit = useTradeKit();
  const queries = useAppQueryClient();
  const accountId = viewer.signedIn ? walletIdentityScope(viewer) : null;
  const getAccessToken = viewer.getAccessToken;
  const api = useMemo(() => ({ getAccessToken: getAccessToken ?? (async () => null) }), [getAccessToken]);
  const identity = useQuery({ ...walletIdentityQuery(accountId ?? "", api.getAccessToken), enabled: active && accountId !== null && !viewer.sessionPending }, queries);
  const wallet = identity.data ?? null;

  const requestQuote = useCallback<CoinSheetTrading["requestQuote"]>((body, signal) => requestTradeQuote({ ...api, signal }, body), [api]);
  // The same catalog read (and cache) as the V1 picker.
  const listCoins = useCallback<CoinSheetTrading["listCoins"]>(async (query, signal, cursor) => {
    const page = await queries.fetchQuery({
      queryKey: queryKeys.tradeCoins(query, cursor ?? null),
      queryFn: ({ signal: own }) => fetchListedTradeCoins({ q: query, cursor }, own),
      staleTime: 60_000,
      retry: false,
    });
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    return { coins: page.coins.map(tradableCoinView), nextCursor: page.next_cursor };
  }, [queries]);

  const trade = async (ask: TradeAsk): Promise<TradeOutcome> => {
    const address = wallet?.address ?? null;
    if (!viewer.signedIn || viewer.sessionPending || tradeKit === null || address === null || ask.quote.quote_id === null || ask.quote.amount_in === null || ask.quote.min_out === null) {
      return { status: "failed", message: diagnosticMessage(WALLET_NOT_READY, { code: "blast_wallet_missing" }), code: "blast_wallet_missing" };
    }
    const result = await tradeKit.send({ quote: ask.quote, coins: { in: ask.inCoin, out: ask.outCoin }, walletAddress: address, acceptFee: ask.acceptFee, idempotencyKey: ask.idempotencyKey, trackPending: true });
    if (result.status === "fee_required") return result;
    if (result.status === "refused") return { status: "failed", message: result.message, code: result.code };
    const end = { inCoin: ask.inCoin, outCoin: ask.outCoin, ask };
    onEnd({ ...end, status: result.status });
    if (result.status === "traded") return { status: "traded" };
    const free = Date.now() + LOST_ANSWER_MS;
    // Blast can pay a fee the trader accepted: the server's answer counts, not the press.
    const payer = result.payer ?? (ask.acceptFee ? "wallet" : "blast");
    const look = keepLateSwap(address, payer === "blast", result.recheck);
    // Sui confirms it late: the form asks after it, and a fill then is a fill like any other. Once the form is free it may hold another amount.
    return { status: "pending", freeAfterMs: LOST_ANSWER_MS, recheck: async () => {
      const now = await look();
      if (now === "confirmed" && Date.now() < free) onEnd({ ...end, status: "traded" });
      return now === "gone" ? "pending" : now;
    } };
  };

  const ready = identity.data !== undefined || identity.isError;
  const trading: CoinSheetTrading = {
    signedIn: viewer.signedIn,
    sessionPending: !!viewer.sessionPending || (viewer.signedIn && active && !ready),
    walletAddress: viewer.signedIn && wallet ? wallet.address : null,
    balanceKnown: wallet !== null,
    onSignIn: signIn,
    requestQuote,
    findRoute: findBrowserRoute,
    listCoins,
    trade,
  };
  // Who pays is promised only once the wallet read says so: a placeholder while it is out, nothing without a wallet.
  return { trading, walletFee: swapWalletFeeOf(wallet?.fee ?? null, trading.sessionPending === true) };
}
