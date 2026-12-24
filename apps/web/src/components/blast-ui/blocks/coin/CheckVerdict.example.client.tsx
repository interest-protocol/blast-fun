"use client";

import { useState } from "react";
import { CheckVerdict, type CheckVerdictView } from "./CheckVerdict.tsx";
import { LINKED_READS, LINKED_UNITS } from "./linked-holders.example-data.ts";
import type { LinksRead } from "./linked-holders.ts";

const LEVELS = {
  low: {
    verdict: { state: "ok", checks: [
      { label: "Top 10", value: "14%", state: "ok" }, { label: "Largest holder", value: "3.1%", state: "ok" },
      { label: "Dev", value: "1.2%", state: "ok" }, { label: "Snipers", value: "0.4%", state: "ok" },
    ] },
    read: LINKED_READS.none,
  },
  medium: {
    verdict: { state: "watch", checks: [{ label: "Top 10", value: "31%", state: "watch" }, { label: "Largest holder", value: "4.8%", state: "ok" }] },
    read: LINKED_READS.small,
  },
  high: {
    verdict: { state: "risk", checks: [
      { label: "Top 10", value: "46%", state: "risk" }, { label: "Largest holder", value: "18%", state: "risk" },
      { label: "Dev", value: "Sold", state: "risk" }, { label: "Snipers", value: "5.2%", state: "watch" },
    ] },
    read: LINKED_READS.answered,
  },
  checking: { verdict: { state: "checking", checks: [{ label: "Largest holder", value: "4.8%", state: "ok" }] }, read: LINKED_READS.none },
  unrated: { verdict: { state: "unrated", checks: [] }, read: LINKED_READS.failed },
  // Any level short of High waits for the read, so only High shows without it.
  unavailable: { verdict: { state: "risk", checks: [{ label: "Top 10", value: "46%", state: "risk" }, { label: "Largest holder", value: "18%", state: "risk" }] }, read: LINKED_READS.failed },
} as const satisfies Record<string, { verdict: CheckVerdictView; read: LinksRead }>;

/** The chip at each level; its Bundle row opens the map. */
export function CheckVerdictFrame({ level }: Readonly<{ level: keyof typeof LEVELS }>) {
  const [open, onOpenChange] = useState(false);
  const { verdict, read } = LEVELS[level];
  return <CheckVerdict verdict={verdict} linked={{ read, units: LINKED_UNITS, open, onOpenChange }} />;
}
