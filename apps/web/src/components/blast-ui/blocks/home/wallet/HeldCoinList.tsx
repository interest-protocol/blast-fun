"use client";

import clsx from "clsx";
import { useRef, type ReactNode } from "react";

import { EmptyState } from "../../../EmptyState.tsx";
import { SearchIcon, WalletIcon } from "../../../Icons.tsx";
import { BoardAction } from "../../../kit/BoardAction.tsx";
import { FieldBox, FieldBoxInput } from "../../../kit/Field.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { VerifiedMark } from "../../../kit/Tag.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import { kitSlots } from "../../../kit/board-slots.ts";
import { PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import styles from "./HeldCoinList.module.css";

/** A coin's mark: SUI and USDC draw their local logo; any other coin its tile (logo, or letter on its generated art). */
export type HeldCoinMark = Readonly<{
  symbol: string;
  pay: PayCoin | null;
  src: string | null;
  toneKey: string;
  tone?: TileTone;
}>;

export type HeldCoinRow = Readonly<{
  key: string;
  mark: HeldCoinMark;
  name: string;
  /** The coin wears the check; `aria` says which. */
  verified?: boolean;
  /** "$4,298.42", or "" without a price. */
  usd: string;
  /** "29.04M AUG". */
  amount: string;
  /** "AUG, 29.04M, worth $4,298.42. Withdraw". */
  aria: string;
}>;

export type HeldCoinListProps = Readonly<{
  query: string;
  onQuery: (text: string) => void;
  /** Null while the wallet loads. */
  rows: readonly HeldCoinRow[] | null;
  onPick: (key: string) => void;
  /** Under the list: no match, or nothing to pick yet. */
  note: string | null;
  /** The way on for a wallet with nothing to pick. */
  emptyAction?: ReactNode;
  /** The search field's, for who puts the focus in it. */
  id?: string;
}>;

export function HeldCoinFace({ mark, size }: Readonly<{ mark: HeldCoinMark; size: 28 | 32 }>) {
  return (
    <span className="ws-ic">
      {mark.pay ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local coin mark, as the board draws it
        <img alt="" height={size} src={PAY_COIN_ICON[mark.pay]} width={size} />
      ) : (
        <Tile src={mark.src} symbol={mark.symbol} tone={mark.tone} toneKey={mark.toneKey} />
      )}
    </span>
  );
}

/** Pick one of the coins you hold, found by ticker or name: what to withdraw, or what to write about. */
export function HeldCoinList({ query, onQuery, rows, onPick, note, emptyAction, id }: HeldCoinListProps) {
  const field = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const searching = query.trim() !== "";
  function clear() {
    onQuery("");
    field.current?.focus();
  }
  return (
    <>
      <FieldBox className={kitSlots.walletSearch} element="div" size="md" surface="toolbar">
        <SearchIcon />
        <FieldBoxInput
          aria-label="Search your coins"
          autoComplete="off"
          id={id}
          onChange={(event) => {
            if (results.current) results.current.scrollTop = 0;
            onQuery(event.currentTarget.value);
          }}
          placeholder="Search coin"
          ref={field}
          spellCheck={false}
          type="search"
          value={query}
        />
      </FieldBox>
      <div className={clsx(styles.results, note && styles.message)} data-ws-results="" ref={results}>
        {rows === null ? (
          <div className="k-sk-visual"><SkeletonCoins /></div>
        ) : (
          <ul aria-label="Your coins" className="ws-cl">
            {rows.map((row) => (
              <li key={row.key}>
                <BoardAction surface="walletChoice" aria-label={row.aria} onClick={() => onPick(row.key)}>
                  <HeldCoinFace mark={row.mark} size={32} />
                  <span className="ws-crn"><b>{row.mark.symbol}{row.verified ? <> <VerifiedMark labelled={false} /></> : null}</b>{row.name.toLowerCase() === row.mark.symbol.toLowerCase() ? null : <span>{row.name}</span>}</span>
                  <span className="num ws-crv"><b>{row.usd}</b><span>{row.amount}</span></span>
                </BoardAction>
              </li>
            ))}
          </ul>
        )}
        {note ? <EmptyState compact icon={searching ? <SearchIcon /> : <WalletIcon />} role="status" title={note}
          action={searching ? <KitButton onClick={clear} size="lg">Clear search</KitButton> : emptyAction} /> : null}
      </div>
    </>
  );
}

/**
 * The coin list before it arrives. Each bar sits in `.ws-cr`'s own flex row, so a stand-in row is
 * the same 56px as a real one and the coins land where the bars stood instead of pushing the panel
 * down. The list carries the breathing, so three rows are one animation.
 */
function SkeletonCoins({ count = 3 }: Readonly<{ count?: number }>) {
  return (
    <ul aria-busy="true" aria-label="Your coins" className="ws-cl k-sk-list">
      {Array.from({ length: count }, (_, index) => (
        <li aria-hidden="true" key={index}>
          <span className="ws-cr">
            <span className="k-sk k-sk-tile sm" />
            <span className="ws-crn"><span className="k-sk k-sk-l1" /></span>
            <span className="ws-crv"><span className="k-sk k-sk-fig" /></span>
          </span>
        </li>
      ))}
    </ul>
  );
}
