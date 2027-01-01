"use client";

import { useState } from "react";

import { useListContent } from "#web/components/blast-ui/list-restoration.ts";

/** "Hide trades under $1", on until the reader turns it off for this visit. `list` names one list on the page; null while its owner holds the switch. */
export function useSmallTrades(list: "pool" | "curve" | "sale" | null) {
  const choice = useState(true);
  useListContent(list && "trades:small:" + list, choice[0], choice[1], { restoreOnMount: true });
  return choice;
}
