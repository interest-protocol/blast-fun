"use client";

/*
 * Which coin a ticket pays with before the person picks one (owner rule: "route from any coin to
 * the coin that you need, the quote coin. Generic everywhere."). The needed coin while it has
 * something to spend; otherwise the first wallet coin in the shared routing order: SUI (above its
 * gas reserve), USDC, then the largest dollar balance. A coin the person picked always wins over
 * this default. `payOrder` and `reserveShortText` are candidates to move into `pay-route.ts`.
 */
import { normalizeStructTag } from "@mysten/sui/utils";
import { useState } from "react";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { PUBLIC_BASE_COINS, type WalletCoinView } from "./coin-model";
import { amountWithSymbol, canTrade, sameCoinType, spendableAtoms } from "./pay-route";

/**
 * SUI an order keeps back for its own network fees, on top of the keeper's gas. A routed payment
 * keeps `SUI_FEE_RESERVE_ATOMS` (coin-model.ts: 0.02 SUI, one transaction's fee); an order may sign two (a swap
 * into the quote coin, then the order itself), so it keeps 0.03 SUI, which covers that reserve
 * and the second fee.
 */
export const ORDER_NETWORK_FEE_ATOMS = 30_000_000n;

function payRank(coin: WalletCoinView): number {
  if (sameCoinType(coin.coinType, SUI_COIN_TYPE)) return 0;
  if (sameCoinType(coin.coinType, USDC_COIN_TYPE)) return 1;
  return 2;
}

/**
 * The wallet coins, other than `needType`, that have something to pay with, in the routing order:
 * SUI with a spendable amount above its gas reserve (no price needed), USDC, then priced coins by
 * dollar value, largest first, ties by coin type. Each coin type once; untradable coins never.
 */
export function payOrder(coins: readonly WalletCoinView[], needType: string): WalletCoinView[] {
  const seen = new Set<string>();
  const order: Readonly<{ coin: WalletCoinView; type: string }>[] = [];
  for (const coin of coins) {
    let type: string;
    try {
      type = normalizeStructTag(coin.coinType);
    } catch {
      continue;
    }
    if (seen.has(type) || sameCoinType(type, needType) || !canTrade(coin) || spendableAtoms(coin) <= 0n) continue;
    if (payRank(coin) === 2 && !(coin.price !== null && coin.price > 0)) continue;
    seen.add(type);
    order.push({ coin, type });
  }
  return order
    .sort((a, b) => payRank(a.coin) - payRank(b.coin) || (b.coin.value ?? 0) - (a.coin.value ?? 0) || (a.type < b.type ? -1 : a.type > b.type ? 1 : 0))
    .map(entry => entry.coin);
}

/** The first coin of `payOrder`, or null when no wallet coin can pay. */
export function firstPayCoin(coins: readonly WalletCoinView[], needType: string): WalletCoinView | null {
  return payOrder(coins, needType)[0] ?? null;
}

/**
 * A ticket's default pay coin: `undefined` while it cannot be decided yet (the needed coin's
 * spendable amount or the wallet's coins are still being read), null to pay with the needed coin
 * itself (it has something to spend, or nothing else can pay), else the coin to route from.
 * `needSpendable` is what the ticket may spend of the needed coin, its own reserves already off.
 */
export function defaultPayCoin(needType: string, needSpendable: bigint | null, coins: readonly WalletCoinView[] | null): WalletCoinView | null | undefined {
  if (needSpendable === null) return undefined;
  if (needSpendable > 0n) return null;
  if (coins === null) return undefined;
  return firstPayCoin(coins, needType);
}

/** The first base coin that is not the traded coin (USDC; SUI on a USDC panel): a direct swap's pay coin before the routing rule can apply. */
export function baseSwapCoin(tradedType: string): WalletCoinView {
  return PUBLIC_BASE_COINS.find(coin => !sameCoinType(coin.coinType, tradedType)) ?? PUBLIC_BASE_COINS[0]!;
}

/** The coin a direct swap pays with before the person picks one: the routing order's first wallet coin, else `baseSwapCoin`. */
export function swapPayDefault(coins: readonly WalletCoinView[], tradedType: string): WalletCoinView {
  return firstPayCoin(coins, tradedType) ?? baseSwapCoin(tradedType);
}

/** A wallet coin by its wallet key (`sui`, `usdc`, or a coin type), as Home's ⚡ names it in `TradeAction.payKey`. */
export function payKeyCoin(coins: readonly WalletCoinView[], key: string): WalletCoinView | null {
  return coins.find(coin => coin.key === key) ?? coins.find(coin => sameCoinType(coin.coinType, key)) ?? null;
}

/**
 * Why a SUI payment falls short when part of the balance stays for gas: what may pay and what
 * stays, e.g. `Not enough SUI: up to 0.98 SUI can pay, 0.02 SUI stays for gas.`
 */
export function reserveShortText(coin: Readonly<{ symbol: string; decimals: number }>, balance: bigint, spendable: bigint): string {
  const kept = balance > spendable ? balance - spendable : 0n;
  return `Not enough ${coin.symbol}: up to ${amountWithSymbol(spendable, coin.decimals, coin.symbol)} can pay, ${amountWithSymbol(kept, coin.decimals, coin.symbol)} stays for gas.`;
}

export type SettledPayDefault = Readonly<{ coin: WalletCoinView | null; settled: boolean }>;

/**
 * The default decided once, the first time `decided` is known, and kept: a later balance read,
 * a poll or a price move never swaps the coin under an amount typed in it. Decided while the person
 * is already `editing` an amount, it keeps the ticket's own coin (null) for the same reason. A new
 * wallet or account (`identity`) decides again.
 */
export function useSettledPayDefault(decided: WalletCoinView | null | undefined, editing: boolean, identity: string): SettledPayDefault {
  const [settled, setSettled] = useState<Readonly<{ coin: WalletCoinView | null; identity: string }> | null>(null);
  const current = settled?.identity === identity ? settled : null;
  if (current === null && decided !== undefined) {
    const next = { coin: editing ? null : decided, identity };
    setSettled(next);
    return { coin: next.coin, settled: true };
  }
  return { coin: current?.coin ?? null, settled: current !== null };
}
