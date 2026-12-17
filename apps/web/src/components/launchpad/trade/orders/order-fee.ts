import type { OrderFee } from "./aftermath-orders.ts";

/**
 * Blast's fee on every limit and DCA fill (owner decision 2026-12-17): the
 * market-trade rate, paid to Blast's treasury multisig from the docs. Literal
 * `NEXT_PUBLIC_*` reads, so Next inlines them into the browser bundle. Unset
 * or invalid: orders carry no Blast fee.
 */
export function orderFee(): OrderFee | null {
  const bps = Number(process.env.NEXT_PUBLIC_BLAST_ORDER_FEE_BPS ?? "");
  const recipient = process.env.NEXT_PUBLIC_BLAST_ORDER_FEE_RECEIVER ?? "";
  if (!Number.isInteger(bps) || bps <= 0 || bps > 1_000 || !/^0x[0-9a-f]{64}$/.test(recipient)) return null;
  return { feeBps: bps, feeRecipient: recipient };
}
