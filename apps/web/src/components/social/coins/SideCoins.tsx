"use client";

import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";

import { cents, HIDDEN_AMOUNT } from "@blast/core/web/format.ts";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import rowStyles from "./CoinRow.module.css";
import { coinAmt, type WalletCoinView } from "./coin-model";

/**
 * A balance line of Settings' "Your wallet": the mark, the name over its
 * category (or ticker), the value over the amount. It is not a control: the
 * card's own Deposit, Withdraw and Bridge sit right under it, so a row that
 * opened a sheet with the same three actions only repeated them (Jose,
 * 2026-12-17). A value without a price is left out.
 */
export function CoinRow({ coin, hidden }: Readonly<{ coin: WalletCoinView; hidden: boolean }>) {
  const amount = hidden ? HIDDEN_AMOUNT : coinAmt(coin, coin.amount);
  const value = hidden ? HIDDEN_AMOUNT : coin.value === null ? null : cents(coin.value);
  const second = coreCoin(coin.coinType)?.category ?? (coin.name === coin.symbol ? null : coin.symbol);
  return (
    <div className={rowStyles.row} data-list-row={coin.key}>
      <CoinMark coin={coin} size={30} />
      <span className={rowStyles.name}>
        <b>{coin.name}</b>
        {second === null ? null : <span>{second}</span>}
      </span>
      <span className={rowStyles.value}>
        {value === null ? null : <b className="num">{value}</b>}
        <span className="num">{amount}</span>
      </span>
    </div>
  );
}
