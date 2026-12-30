"use client";

import { useState } from "react";
import type { CheckVerdictLinked, CheckVerdictView } from "#web/components/blast-ui/blocks/coin/CheckVerdict.tsx";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { linkedCheckState, withFewHolders } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";

import { checkStatsOf, type CheckSource } from "./coin-checks.ts";
import { useCoinLinks, useInView } from "./coin-linked-holders.ts";
import type { CheckStats } from "./coin-risk.ts";
import { dockVerdict, dockVerdictState, judgedChecks, verdictFacts } from "./coin-risk.ts";

/**
 * The Checks card's possibly-linked-wallets read, the ref for its row and its map's open state: the
 * read polls only while that row is in view, and wallet names are looked up only once the map is open.
 */
export function useCheckLinks(coinType: string, expected: ExpectedDeployment | null, dev: string | null = null) {
  const [rowRef, visible] = useInView<HTMLElement>();
  const [open, onOpenChange] = useState(false);
  return { rowRef, open, onOpenChange, read: useCoinLinks(coinType, expected, visible, dev, open) };
}

/**
 * The risk level beside Buy and the checks behind it, from the card's figures. On a phone the card sits far below the
 * docked bar, so the bar starts the linked-wallets read itself, sharing the card's cache entry,
 * and asks again only before the answer gets too old (the card polls while it is on screen, and the map while it is open). Until that answer is in it shows only
 * High (`dockVerdict`) and otherwise "pending", a skeleton in the chip's room. The read starts with the coin, not with
 * the card's figures. Once both have answered the chip always says something (`dockVerdictState`).
 */
export function useCheckVerdict(
  source: CheckSource | null,
  sourceLoading: boolean,
  coinType: string,
  expected: ExpectedDeployment | null,
  dev: string | null,
  fallback?: CheckStats,
): Readonly<{ verdict: CheckVerdictView | "pending" }> & Omit<CheckVerdictLinked, "units"> {
  const [open, onOpenChange] = useState(false);
  const links = useCoinLinks(coinType, expected, Boolean(coinType), dev, open, open);
  const stats = source ? checkStatsOf(source) : fallback;
  const read = withFewHolders(links, !!stats?.holders);
  const linked = linkedCheckState(read);
  // Without the coin's row Bundle still counts, but only as High: the unread checks could be worse than any lower level.
  const { checks } = judgedChecks(stats ?? { unread: true }, linked);
  // From the stats, not `checks`: those are null when no check has a figure. Only a listed coin's row is read again.
  const settled = source && stats?.unread ? "unread" : "settled";
  const figures = !source && sourceLoading ? "loading" : settled;
  // A page that does not know its coin yet has no read to wait for.
  const state = coinType ? dockVerdictState(dockVerdict(checks, linked), figures, linked) : "unrated";
  return { verdict: state === "pending" ? state : { state, checks: verdictFacts(checks) }, read, open, onOpenChange };
}
