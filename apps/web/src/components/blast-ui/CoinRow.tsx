"use client";

import { coinMarks } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { coinCopy } from "./blocks/profile/coin-copy.ts";
import { CoinMark } from "./CoinMark.tsx";
import { DataRow, type DataRowProps } from "./DataList.tsx";

export type RowCoin = Readonly<{
  /** The full coin type: what the copy beside the ticker copies. Null when it is not known. */
  type?: string | null;
  symbol: string;
  icon?: string | null;
  /** The logo is still being read. */
  iconPending?: boolean;
  /** Its whole name, on hover. */
  name?: string | null;
  /** From the read. What our coin list says is known here, so every list draws the same check. */
  verified?: boolean;
  /** What picks the mark's colour when it has no picture: the coin type unless the coin has another key. */
  key?: string;
}>;

/** A {@link DataRow} about a coin. Every list leads with the same mark, ticker, verified mark and copy. */
export function CoinRow({ coin, ...row }: Readonly<{ coin: RowCoin }> & Omit<DataRowProps, "mark" | "name" | "copy" | "verified">) {
  const { type, symbol, icon = null, iconPending, name, verified, key } = coin;
  const marks = coinMarks(type ?? "", verified);
  return <DataRow
    {...row}
    copy={coinCopy(type, symbol)}
    mark={<CoinMark size={40} coin={{ key: key ?? type ?? symbol, coinType: type ?? undefined, symbol, iconUrl: icon, iconPending }} />}
    name={symbol}
    title={row.title ?? name ?? undefined}
    verified={marks.verifiedCommunity ? "community" : marks.verified}
  />;
}
