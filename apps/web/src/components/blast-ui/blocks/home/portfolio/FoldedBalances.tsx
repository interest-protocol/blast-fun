"use client";

import { useState, type MouseEvent } from "react";

import { DisclosureButton } from "../../../kit/DisclosureButton.tsx";
import styles from "./FoldedBalances.module.css";

/** A coin worth a few cents at most; it folds with the others like it. */
type Foldable = Readonly<{ key: string; dust?: true }>;

/** What a list draws, in order: every coin worth reading, the fold's own line, then what it holds while open. */
export type FoldedCoins<Coin extends Foldable> = Readonly<{
  shown: readonly Coin[];
  opened: readonly Coin[];
  /** Null when nothing folds: one small coin takes the same room as the line would. */
  fold: Readonly<{ count: number; open: boolean; toggle: () => void }> | null;
}>;

/** Folds the small coins of a list. `openAt`: a coin the reader comes back to, so its row is there again. */
export function useFoldedBalances<Coin extends Foldable>(coins: readonly Coin[], openAt?: string | null): FoldedCoins<Coin> {
  const [open, setOpen] = useState(false);
  // The list may still be loading when they come back, so the fold opens as the row arrives, and once.
  const [found, setFound] = useState<string | null>(null);
  if (openAt && found !== openAt && coins.some((coin) => coin.dust && coin.key === openAt)) {
    setFound(openAt);
    setOpen(true);
  }
  const small = coins.filter((coin) => coin.dust);
  if (small.length < 2) return { shown: coins, opened: [], fold: null };
  return { shown: coins.filter((coin) => !coin.dust), opened: open ? small : [], fold: { count: small.length, open, toggle: () => setOpen(!open) } };
}

/** The line sits last, often at the list's bottom edge, so what it opened is brought into view without losing the line. */
function reveal(line: HTMLElement, count: number) {
  const row = line.closest("li") ?? line;
  let last: Element = row;
  for (let step = 0; step < count; step++) last = last.nextElementSibling ?? last;
  last.scrollIntoView({ block: "nearest" });
  row.scrollIntoView({ block: "nearest" });
}

/** The fold's line: "6 small balances" and what they add up to. */
export function FoldedBalances({ count, open, toggle, total }: NonNullable<FoldedCoins<Foldable>["fold"]> & Readonly<{ total: string }>) {
  const press = ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
    toggle();
    if (!open) requestAnimationFrame(() => reveal(currentTarget, count));
  };
  return (
    <DisclosureButton aria-expanded={open} className={styles.line} onClick={press} variant="ghost">
      <span>{count} small balances</span>
      <span className={styles.total}>{total}</span>
    </DisclosureButton>
  );
}
