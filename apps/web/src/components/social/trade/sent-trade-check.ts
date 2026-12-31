import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { lastMoment, lookAtTrade } from "#web/components/launchpad/trade/open-trade.ts";

import { clearSentTrade, type SentTrade } from "./sent-trades.ts";
import type { TradeLook } from "./trade-kit.ts";
import { readTradeSettlement } from "./trade-settlement.ts";

/** How long one look at a sent trade may take. */
export const LOOK_MS = 8_000;

/** The objects only this transaction may use at this version: the wallet's coins, and the coins that pay the gas. */
export function ownObjects(bytes: Uint8Array): SentTrade["objects"] {
  const data = bcs.TransactionData.parse(bytes).V1;
  const inputs = data?.kind.ProgrammableTransaction?.inputs.flatMap((input) => input.Object?.ImmOrOwnedObject ?? []) ?? [];
  return [...inputs, ...(data?.gasData.payment ?? [])].map(({ objectId, version }) => ({ id: objectId, version: String(version) }));
}

/**
 * Whether a transaction that Sui does not show can never run: another one, in a checkpoint, used up a coin object it holds
 * at the same version. Sui runs one transaction per object version, so this is proof. A lost answer or a slow node is not,
 * and neither is an answer about any other transaction than the one asked for, this one's own included.
 */
export async function neverRuns(client: ClientWithCoreApi, { digest, objects }: SentTrade): Promise<boolean> {
  const signal = AbortSignal.timeout(LOOK_MS);
  for (const { id, version } of objects) {
    try {
      const { object } = await client.core.getObject({ objectId: id, include: { previousTransaction: true }, signal });
      const user = object.previousTransaction;
      if (object.version === version || !user || user === digest) continue;
      const result = await client.core.getTransaction({ digest: user, include: { effects: true }, signal });
      const { effects, checkpoint } = result.Transaction ?? result.FailedTransaction;
      if (effects.transactionDigest !== user || checkpoint === null) continue;
      if (effects.changedObjects.some((change) => normalizeSuiAddress(change.objectId) === normalizeSuiAddress(id) && change.inputVersion === version)) return true;
    } catch { /* This object says nothing; another may. */ }
  }
  return false;
}

/**
 * Finds out how a sent trade ended, one look at a time whoever asks, and then forgets it. One that Sui no longer knows
 * is `gone`, not failed: a node may have dropped it, and only `neverRuns` is proof that nothing was traded.
 */
export function sentTradeCheck(client: ClientWithCoreApi, wallet: string, sent: SentTrade, settled: (now: Exclude<TradeLook, "pending">) => void): () => Promise<TradeLook> {
  const untilMs = lastMoment(sent.sentAt, sent.sponsored);
  let look: Promise<TradeLook> | null = null;
  const read = async (): Promise<TradeLook> => {
    const shown = await lookAtTrade(() => readTradeSettlement(client, sent.digest), untilMs).catch(() => "pending" as const);
    const open = shown === "pending" || shown === "gone";
    const now = open && await neverRuns(client, sent) ? "failed" : shown;
    if (now === "pending") look = null;
    else {
      clearSentTrade(wallet, sent, now);
      settled(now);
    }
    return now;
  };
  return () => look ??= read();
}
