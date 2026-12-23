"use client";

import { useRef, useState } from "react";

import { applyLoad, applyPaste, isListPaste, rowsFromText, type AirdropMode, type DraftRow, type RowsDraft } from "#web/lib/airdrop/airdrop-model.ts";

/** A file over this size is not a wallet list (10,000 rows of address and amount fit in about 1 MB). */
export const MAX_LIST_BYTES = 2_000_000;

const EMPTY: RowsDraft = { rows: [{ id: 0, address: "", amount: "" }], mode: "same", amount: "" };

const plural = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "wallet" : "wallets"}`;

/**
 * The airdrop's wallet rows, the amounts mode and the same-amount field, edited together so a
 * paste or a file can set all three at once, and the last removal, clear or file can be undone.
 * Any other edit ends the Undo, so it never brings back rows over newer changes. `initial` and
 * `initialUndo` (an Undo offered from the start) let a catalog example open on a given state.
 */
export function useAirdropRows(initial: RowsDraft = EMPTY, initialUndo: string | null = null) {
  const nextId = useRef(Math.max(0, ...initial.rows.map((row) => row.id)) + 1);
  const [draft, setDraft] = useState<RowsDraft>(initial);
  const [undo, setUndo] = useState<Readonly<{ draft: RowsDraft; text: string }> | null>(initialUndo ? { draft: initial, text: initialUndo } : null);
  const filled = draft.rows.filter((row) => row.address.trim() || row.amount.trim()).length;

  function newRow(): DraftRow {
    return { id: nextId.current++, address: "", amount: "" };
  }
  function edit(next: RowsDraft) {
    setDraft(next);
    setUndo(null);
  }
  function replace(next: RowsDraft, text: string) {
    setUndo(filled ? { draft, text } : null);
    setDraft(next);
  }
  function rowsOf(text: string): DraftRow[] {
    const { rows } = rowsFromText(text, nextId.current);
    nextId.current += rows.length;
    return rows;
  }

  return {
    rows: draft.rows,
    mode: draft.mode,
    amount: draft.amount,
    undo: undo?.text ?? null,
    setMode: (mode: AirdropMode) => edit({ ...draft, mode }),
    setAmount: (amount: string) => edit({ ...draft, amount }),
    change(id: number, patch: Partial<Pick<DraftRow, "address" | "amount">>) {
      edit({ ...draft, rows: draft.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) });
    },
    remove(id: number) {
      const rows = draft.rows.length === 1 ? [newRow()] : draft.rows.filter((row) => row.id !== id);
      const row = draft.rows.find((candidate) => candidate.id === id);
      if (row && (row.address.trim() || row.amount.trim())) replace({ ...draft, rows }, "Wallet removed");
      else edit({ ...draft, rows });
    },
    /** Adds an empty row at the end and returns its id. */
    add(): number {
      const row = newRow();
      edit({ ...draft, rows: [...draft.rows, row] });
      return row.id;
    },
    /** A list pasted into row `id` (or on the page, -1) fills rows from there; false lets the field take the text. */
    paste(id: number, text: string): boolean {
      if (!isListPaste(text)) return false;
      const pasted = rowsOf(text);
      if (pasted.length === 0) return false;
      edit(applyPaste(draft, id, pasted));
      return true;
    },
    /** A chosen or dropped file replaces the rows; false when it holds no wallet or is too large to be a list. */
    load(text: string): boolean {
      if (text.length > MAX_LIST_BYTES) return false;
      const loaded = rowsOf(text);
      if (loaded.length === 0) return false;
      replace(applyLoad(draft, loaded), `Replaced ${plural(filled)}`);
      return true;
    },
    clear() {
      replace({ ...draft, rows: [newRow()] }, `Cleared ${plural(filled)}`);
    },
    /** Empties the list an airdrop paid, with no Undo: those wallets were just paid. A list that replaced it since stays. */
    reset(paid: RowsDraft["rows"]) {
      const row = newRow();
      setUndo(null);
      setDraft((shown) => (shown.rows === paid ? { ...shown, rows: [row] } : shown));
    },
    restore() {
      if (!undo) return;
      setDraft(undo.draft);
      setUndo(null);
    },
  };
}

export type AirdropRows = ReturnType<typeof useAirdropRows>;
