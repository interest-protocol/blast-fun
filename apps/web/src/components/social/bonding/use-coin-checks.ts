"use client";

import { useState } from "react";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { linkedCheckState } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";

import { checkStatsOf, type CheckSource } from "./coin-checks.ts";
import { useCoinLinks, useInView } from "./coin-linked-holders.ts";
import { dockVerdict, dockVerdictState, judgedChecks, type DockVerdict } from "./coin-risk.ts";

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
 * The Checks verdict beside Buy, from the card's figures. On a phone the card sits far below the
 * docked bar, so the bar starts the linked-wallets read itself: once, sharing the card's cache entry,
 * and without polling (the card polls while it is on screen). Until that answer is in it shows only
 * Risky (`dockVerdict`) and otherwise "pending", a skeleton holding the chip's room so Buy and Sell do
 * not move when the word lands. That holds from first paint: the read starts with the coin, not with
 * the card's figures, so the room is held while either is on its way. Null once there is nothing to
 * say (no figures once the read has answered): only then do Buy and Sell take the row.
 */
export function useCheckVerdict(
  source: CheckSource | null,
  sourceLoading: boolean,
  coinType: string,
  expected: ExpectedDeployment | null,
): DockVerdict | "pending" | null {
  const linked = linkedCheckState(useCoinLinks(coinType, expected, Boolean(coinType), null, false, false));
  if (!coinType) return null;
  const verdict = source ? dockVerdict(judgedChecks(checkStatsOf(source), linked).checks, linked) : null;
  return dockVerdictState(verdict, source ? "ready" : sourceLoading ? "loading" : "missing", linked);
}
