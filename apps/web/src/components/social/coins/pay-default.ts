"use client";

/*
 * Which coin a ticket pays with before the person picks one (owner rule: "route from any coin to
 * the coin that you need, the quote coin. Generic everywhere."). The needed coin while it has
 * something to spend; otherwise the first wallet coin the shared routing order would try: SUI
 * (above its gas reserve), USDC, then the largest dollar balance. A coin the person picked always
 * wins over this default.
 */
import { useState } from "react";

import { PUBLIC_BASE_COINS, type WalletCoinView } from "./coin-model";
import { routeCandidates, sameCoinType, spendableAtoms } from "./pay-route";

/** The smallest positive amount: one atom of any priced coin covers it, so every coin with something to route qualifies. */
const ANY_AMOUNT_USD = Number.MIN_VALUE;

/**
 * The first wallet coin, other than `needType`, that could pay something toward it, in the routing
 * order: SUI above its gas reserve, USDC, then the largest dollar balance. Null when none can.
 */
export function firstPayCoin(coins: readonly WalletCoinView[], needType: string): WalletCoinView | null {
  const need = { coinType: needType, symbol: "", decimals: 0, atoms: 0n, usd: ANY_AMOUNT_USD };
  return routeCandidates(coins, need, 0)[0]?.coin ?? null;
}

/**
 * A ticket's default pay coin: `undefined` while it cannot be decided yet (the needed coin's
 * balance or the wallet's coins are still being read), null to pay with the needed coin itself
 * (it has something to spend, or nothing else can route), else the coin to route from.
 * `needAtoms` is the wallet's balance of the needed coin; SUI keeps its gas reserve.
 */
export function defaultPayCoin(needType: string, needAtoms: bigint | null, coins: readonly WalletCoinView[] | null): WalletCoinView | null | undefined {
  if (needAtoms === null) return undefined;
  if (spendableAtoms({ coinType: needType, atoms: needAtoms }) > 0n) return null;
  if (coins === null) return undefined;
  return firstPayCoin(coins, needType);
}

/**
 * The coin a direct swap pays with before the person picks one: the routing order's first wallet
 * coin that is not the traded coin. Until the wallet is read, or when no coin can pay, the first
 * base coin that is not the traded coin (USDC; SUI on a USDC panel), whose exact balance read then
 * says what it holds: an unread wallet is no evidence that SUI can pay.
 */
export function swapPayDefault(coins: readonly WalletCoinView[], tradedType: string): WalletCoinView {
  const base = PUBLIC_BASE_COINS.find(coin => !sameCoinType(coin.coinType, tradedType)) ?? PUBLIC_BASE_COINS[0]!;
  return firstPayCoin(coins, tradedType) ?? base;
}

/** A wallet coin by its wallet key (`sui`, `usdc`, or a coin type), as Home's ⚡ names it in `TradeAction.payKey`. */
export function payKeyCoin(coins: readonly WalletCoinView[], key: string): WalletCoinView | null {
  return coins.find(coin => coin.key === key) ?? coins.find(coin => sameCoinType(coin.coinType, key)) ?? null;
}

/**
 * The default decided once, the first time `decided` is known, and kept: a later balance read
 * never swaps the coin under an amount typed in it. Decided while the person is already `editing`
 * an amount, it keeps the needed coin for the same reason.
 */
export function useSettledPayDefault(decided: WalletCoinView | null | undefined, editing: boolean): WalletCoinView | null {
  const [settled, setSettled] = useState<Readonly<{ coin: WalletCoinView | null }> | null>(null);
  if (settled === null && decided !== undefined) {
    const next = { coin: editing ? null : decided };
    setSettled(next);
    return next.coin;
  }
  return settled?.coin ?? null;
}
