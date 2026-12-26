import { blastSuiDepositReceiptType, decodeBlastSuiDepositReceiptObject } from "@interest-protocol/blast-sdk/blast-sui";
import { ObjectError, type ClientWithCoreApi } from "@mysten/sui/client";
import { normalizeStructTag } from "@mysten/sui/utils";
import { LRUCache } from "lru-cache";
import { SingleFlight } from "@blast/server/modules/mission-control/card-images/single-flight.ts";
import type { DepositReceipt, EpochClock, LstReceiptDependencies } from "./route.ts";

/** A receipt never changes; it can only be claimed or cancelled, so a short share is enough. */
const RECEIPT_SHARE_MS = 30_000;
const EPOCH_SHARE_MS = 5_000;

type Released = Readonly<{ client: ClientWithCoreApi; originalPackageId: string }>;

/** Receipts and the epoch from a fullnode, shared by every picture this process draws. */
export function createLstReceiptReads(released: () => Released | null): Pick<LstReceiptDependencies, "receipt" | "epoch"> {
  const receipts = new LRUCache<string, { value: DepositReceipt | null }>({ max: 5_000, ttl: RECEIPT_SHARE_MS });
  const receiptFlights = new SingleFlight<DepositReceipt | null>();
  const epochs = new LRUCache<string, EpochClock>({ max: 1, ttl: EPOCH_SHARE_MS });
  const epochFlights = new SingleFlight<EpochClock>();

  return {
    async receipt(receiptId) {
      const chain = released();
      if (!chain) return null;
      const kept = receipts.get(receiptId);
      if (kept) return kept.value;
      return receiptFlights.run(receiptId, async () => {
        const value = await readReceipt(chain, receiptId);
        receipts.set(receiptId, { value });
        return value;
      }).promise;
    },
    async epoch() {
      const chain = released();
      if (!chain) throw new LstNotReleased();
      return epochs.get("current") ?? epochFlights.run("current", async () => {
        const value = await readEpoch(chain.client);
        epochs.set("current", value);
        return value;
      }).promise;
    },
  };
}

class LstNotReleased extends Error {
  override name = "LstNotReleased";
}

async function readReceipt({ client, originalPackageId }: Released, receiptId: string): Promise<DepositReceipt | null> {
  const object = await liveObject(client, receiptId);
  if (!object || object.type !== normalizeStructTag(blastSuiDepositReceiptType(originalPackageId))) return null;
  const { principalSui, activationEpoch } = decodeBlastSuiDepositReceiptObject(object, originalPackageId);
  return { principalSui, activationEpoch };
}

async function liveObject(client: ClientWithCoreApi, objectId: string) {
  try {
    const { object } = await client.core.getObject({ objectId, include: { content: true } });
    return object;
  } catch (error) {
    if (error instanceof ObjectError && (error.reason === "notFound" || error.reason === "deleted")) return null;
    throw error;
  }
}

async function readEpoch(client: ClientWithCoreApi): Promise<EpochClock> {
  const { systemState } = await client.core.getCurrentSystemState();
  return {
    epoch: BigInt(systemState.epoch),
    startedAtMs: Number(systemState.epochStartTimestampMs),
    durationMs: Number(systemState.parameters.epochDurationMs),
    safeMode: systemState.safeMode,
  };
}
