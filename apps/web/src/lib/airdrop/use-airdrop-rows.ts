"use client";

import { useRef, useState } from "react";
// react-doctor-disable-next-line react-doctor/no-flush-sync -- A file must be drawn before the next key or press reaches the list; this page has no view transitions.
import { flushSync } from "react-dom";

import { applyLoad, applyPaste, isFilled, isListPaste, rowsFromText, writtenOut, type AirdropMode, type DraftRow, type RowsDraft } from "#web/lib/airdrop/airdrop-model.ts";

/** A file over this size is not a wallet list (10,000 rows of address and amount fit in about 1 MB). */
export const MAX_LIST_BYTES = 2_000_000;

const EMPTY: RowsDraft = { rows: [{ id: 0, address: "", amount: "" }], mode: "same", amount: "" };

type ListState = Readonly<{ draft: RowsDraft; undo: Readonly<{ draft: RowsDraft; text: string }> | null }>;

const plural = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "wallet" : "wallets"}`;

/**
 * The airdrop's wallet rows, the amounts mode and the same-amount field, edited together so a
 * paste or a file can set all three at once, and the last removal, clear or file can be undone.
 * Any other edit ends the Undo, so it never brings back rows over newer changes. `initial` and
 * `initialUndo` (an Undo offered from the start) let a catalog example open on a given state.
 */
export function useAirdropRows(initial: RowsDraft = EMPTY, initialUndo: string | null = null) {
  const nextId = useRef(Math.max(0, ...initial.rows.map((row) => row.id)) + 1);
  const [{ draft, undo }, setList] = useState<ListState>({ draft: initial, undo: initialUndo ? { draft: initial, text: initialUndo } : null });

  function newRow(): DraftRow {
    return { id: nextId.current++, address: "", amount: "" };
  }
  // Every change starts from the rows as they are by then: a file can finish loading after the list it replaces was paid.
  function edit(change: (draft: RowsDraft) => RowsDraft) {
    setList((now) => ({ draft: change(now.draft), undo: null }));
  }
  function replace(change: (draft: RowsDraft) => RowsDraft, text: (filled: number) => string) {
    setList((now) => {
      const filled = now.draft.rows.filter(isFilled).length;
      return { draft: change(now.draft), undo: filled ? { draft: now.draft, text: text(filled) } : null };
    });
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
    setMode: (mode: AirdropMode) => edit((now) => ({ ...now, mode })),
    setAmount: (amount: string) => edit((now) => ({ ...now, amount })),
    change(id: number, patch: Partial<Pick<DraftRow, "address" | "amount">>) {
      edit((now) => ({ ...now, rows: now.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) }));
    },
    /** Writes every short system address out in full, as leaving its field does. */
    writeOut: () => edit((now) => ({ ...now, rows: now.rows.map((row) => ({ ...row, address: writtenOut(row.address) })) })),
    remove(id: number) {
      const empty = newRow();
      setList((now) => {
        const removed = now.draft.rows.find((row) => row.id === id);
        if (!removed) return now;
        const rows = now.draft.rows.length === 1 ? [empty] : now.draft.rows.filter((row) => row !== removed);
        return { draft: { ...now.draft, rows }, undo: isFilled(removed) ? { draft: now.draft, text: "Wallet removed" } : null };
      });
    },
    /** Adds an empty row at the end and returns its id. */
    add(): number {
      const row = newRow();
      edit((now) => ({ ...now, rows: [...now.rows, row] }));
      return row.id;
    },
    /** A list pasted into row `id` (or on the page, -1) fills rows from there; false lets the field take the text. */
    paste(id: number, text: string): boolean {
      if (!isListPaste(text)) return false;
      const pasted = rowsOf(text);
      if (pasted.length === 0) return false;
      edit((now) => applyPaste(now, id, pasted));
      return true;
    },
    /** A chosen or dropped file replaces the rows; false when it holds no wallet or is too large to be a list. */
    load(text: string): boolean {
      if (text.length > MAX_LIST_BYTES) return false;
      const loaded = rowsOf(text);
      if (loaded.length === 0) return false;
      // Drawn at once: a file arrives by itself, and a key or press meant for the old rows must not land on it unseen.
      flushSync(() => replace((now) => applyLoad(now, loaded), (filled) => `Replaced ${plural(filled)}`));
      return true;
    },
    clear() {
      const empty = newRow();
      replace((now) => ({ ...now, rows: [empty] }), (filled) => `Cleared ${plural(filled)}`);
    },
    /** Takes out the wallets an airdrop paid, with no Undo. What was pasted, loaded or typed since stays. */
    reset(paid: RowsDraft["rows"]) {
      const empty = newRow();
      const addresses = new Map(paid.map((row) => [row.id, row.address]));
      edit((now) => {
        const rows = now.rows.filter((row) => addresses.get(row.id) !== row.address);
        return { ...now, rows: rows.length ? rows : [empty] };
      });
    },
    restore() {
      // Only the Undo on screen: once a payment took the paid wallets out, the earlier one brings nothing back.
      setList((now) => (undo && now.undo === undo ? { draft: undo.draft, undo: null } : now));
    },
  };
}

export type AirdropRows = ReturnType<typeof useAirdropRows>;
