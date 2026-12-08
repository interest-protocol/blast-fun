"use client";

import { NO_VALUE } from "@blast/core/web/format.ts";
import { deploymentMismatch, type ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";

import { useChartPrice, type ChartPriceUpdate } from "../chart/chart-live-price";
import { formatPricePerToken } from "./coin-format";

/** Reuses the chart's accepted prices on the tab's existing connection. */
export function StreamedPrice({ poolKey, expected, checkpoint, opening, memeDecimals, quoteDecimals, quoteSymbol }: Readonly<{
  poolKey: string;
  expected: ExpectedDeployment | null;
  checkpoint: number | null;
  /** An untraded curve's opening price, until the chart has a trade. */
  opening?: ChartPriceUpdate;
  memeDecimals: number;
  quoteDecimals: number;
  quoteSymbol: string;
}>) {
  // The opening stands in under the chart read's provenance, so check its own deployment first.
  const accepted = opening && !deploymentMismatch(opening.provenance, expected) ? opening : undefined;
  const update = useChartPrice(poolKey, checkpoint, undefined, accepted);
  if (!update || deploymentMismatch(update.provenance, expected)) return NO_VALUE;
  return <span>{formatPricePerToken(update.price, memeDecimals, quoteDecimals, 4)} {quoteSymbol}</span>;
}
