import { bcs } from "@mysten/sui/bcs";

import type { SentTrade } from "./sent-trades.ts";

/** The objects only this transaction may use at this version: the wallet's coins, and the coins that pay the gas. */
export function ownObjects(bytes: Uint8Array): SentTrade["objects"] {
  const data = bcs.TransactionData.parse(bytes).V1;
  const inputs = data?.kind.ProgrammableTransaction?.inputs.flatMap((input) => input.Object?.ImmOrOwnedObject ?? []) ?? [];
  return [...inputs, ...(data?.gasData.payment ?? [])].map(({ objectId, version }) => ({ id: objectId, version: String(version) }));
}
