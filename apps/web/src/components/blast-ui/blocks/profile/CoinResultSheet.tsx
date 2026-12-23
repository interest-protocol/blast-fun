"use client";

import type { ReactNode } from "react";
import { KitWindow, KitWindowPopup } from "../../kit/KitWindow.tsx";
import styles from "./CoinResultSheet.module.css";

export type SheetFact = Readonly<{ key: string; label: string; value: ReactNode }>;

/**
 * What a row of coins opens (a position, a trade): one figure first, how it went under it, the
 * facts behind it, then what to do next. A sheet on the phone, a dialog on desktop.
 */
export function CoinResultSheet({ title, mark, label, value, result, facts, lines, share, actions, open, onClose, onClosed }: Readonly<{
  title: string;
  mark: ReactNode;
  /** What the figure is: "Value", "Bought 2h ago". */
  label: ReactNode;
  value: ReactNode;
  result?: ReactNode;
  /** Up to three figures side by side. */
  facts?: readonly SheetFact[];
  /** The record behind them, one line each. */
  lines?: readonly SheetFact[];
  share?: ReactNode;
  actions: ReactNode;
  open: boolean;
  onClose: () => void;
  onClosed?: () => void;
}>) {
  return (
    <KitWindow open={open} onOpenChange={next => { if (!next) onClose(); }} onOpenChangeComplete={next => { if (!next) onClosed?.(); }}>
      <KitWindowPopup title={title}>
        <div className={styles.hero}>
          {mark}
          <div className={styles.worth}>
            <span className={styles.label}>{label}</span>
            <span className={styles.value}>{value}</span>
            {result}
          </div>
        </div>
        {facts?.length ? <dl className={styles.facts}>
          {facts.map(fact => <div key={fact.key}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
        </dl> : null}
        {lines?.length ? <dl className={styles.lines}>
          {lines.map(line => <div key={line.key}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}
        </dl> : null}
        {share ? <div className={styles.share}>{share}</div> : null}
        <div className={styles.actions}>{actions}</div>
      </KitWindowPopup>
    </KitWindow>
  );
}

/** How it went, in its colour, under the sheet's figure. */
export function SheetResult({ tone, amount, pct }: Readonly<{ tone: "up" | "down" | null; amount: string; pct?: string | null }>) {
  return <span className={styles.gain} data-tone={tone ?? undefined}>{amount}{pct ? <> <span className={styles.pct}>{pct}</span></> : null}</span>;
}

/** Why there is no result to show. */
export function SheetNote({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={styles.missing}>{children}</span>;
}
