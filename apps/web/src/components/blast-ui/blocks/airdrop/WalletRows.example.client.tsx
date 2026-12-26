"use client";

import { useMemo } from "react";

import { parseRows, sameAmountAtoms, type DraftRow } from "#web/lib/airdrop/airdrop-model.ts";
import { useAirdropRows } from "#web/lib/airdrop/use-airdrop-rows.ts";

import { WalletRows } from "./WalletRows.tsx";

/** The rows on the page's own state and parsing, so paste, notes, pages, removal and Undo behave as on /airdrop. */
export function WalletRowsDemo({ initial, amounts, unit = "PIP", undo = null }: Readonly<{ initial: readonly DraftRow[]; amounts: boolean; unit?: string; undo?: string | null }>) {
  const rows = useAirdropRows({ rows: initial, mode: amounts ? "listed" : "same", amount: "100" }, undo);
  const notes = useMemo(() => parseRows(rows.rows, rows.mode, 6, sameAmountAtoms(rows.amount, 6)).notes, [rows.rows, rows.mode, rows.amount]);
  return (
    <WalletRows
      amounts={rows.mode === "listed"}
      notes={notes}
      onAdd={rows.add}
      onChange={rows.change}
      onClear={rows.clear}
      onPaste={rows.paste}
      onRemove={rows.remove}
      onUndo={rows.restore}
      rows={rows.rows}
      undo={rows.undo}
      unit={unit}
    />
  );
}
