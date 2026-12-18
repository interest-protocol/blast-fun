"use client";

import { useState } from "react";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { linkedCheckState } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";

import { checkStatsOf, type CheckSource } from "./coin-checks.ts";
import { useCoinLinks, useInView } from "./coin-linked-holders.ts";
import { dockVerdict, judgedChecks, type DockVerdict } from "./coin-risk.ts";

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
 * Risky (`dockVerdict`) and otherwise "pending", which keeps the chip's room empty so Buy and Sell do
 * not move when the word lands. Null once there is nothing to say: the bar draws Buy and Sell alone.
 */
export function useCheckVerdict(source: CheckSource | null, coinType: string, expected: ExpectedDeployment | null): DockVerdict | "pending" | null {
  const linked = linkedCheckState(useCoinLinks(coinType, expected, Boolean(source && coinType), null, false, false));
  if (!source || !coinType) return null;
  const verdict = dockVerdict(judgedChecks(checkStatsOf(source), linked).checks, linked);
  return verdict ?? (linked === undefined || linked === "loading" ? "pending" : null);
}
