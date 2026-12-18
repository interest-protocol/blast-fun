"use client";

import { useState } from "react";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { linkedCheckState } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";

import { checkStatsOf, type CheckSource } from "./coin-checks.ts";
import { useCoinLinks, useInView } from "./coin-linked-holders.ts";
import { dockVerdict, judgedChecks } from "./coin-risk.ts";

/**
 * The Checks card's possibly-linked-wallets read, the ref for its row and its map's open state: the
 * read starts once that row is in view, so a visitor who never scrolls to it costs no request, and
 * wallet names are looked up only once the map is open.
 */
export function useCheckLinks(coinType: string, expected: ExpectedDeployment | null, dev: string | null = null) {
  const [rowRef, visible] = useInView<HTMLDivElement>();
  const [open, onOpenChange] = useState(false);
  return { rowRef, open, onOpenChange, read: useCoinLinks(coinType, expected, visible, dev, open) };
}

/**
 * The Checks verdict beside Buy, from the card's figures. It reads the linked-wallets answer the
 * card's row has fetched and never starts that read itself, so it costs no request; until that
 * answer is in, it shows only Risky (`dockVerdict`). With no source yet it is null, and the slot
 * still draws, so Buy and Sell never move when the word arrives or changes.
 */
export function useCheckVerdict(source: CheckSource | null, coinType: string, expected: ExpectedDeployment | null) {
  const linked = linkedCheckState(useCoinLinks(coinType, expected, false));
  return source ? dockVerdict(judgedChecks(checkStatsOf(source), linked).checks, linked) : null;
}
