import { createHmac } from "node:crypto";

import type { GrpcTypes } from "@mysten/sui/grpc";
import { isValidTransactionDigest } from "@mysten/sui/utils";

import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

import { mainnet, popular, pump } from "./source-codec.ts";
import type { Venue } from "./types.ts";

// Request the same evidence for the live stream and bounded repair reads.
export const readMask = {
  paths: [
    "sequence_number",
    "digest",
    "summary.timestamp",
    "summary.previous_digest",
    "summary.content_digest",
    "contents.digest",
    "contents.transactions.transaction",
    "contents.transactions.effects",
    "transactions.digest",
    "transactions.effects.status",
    "transactions.effects.digest",
    "transactions.effects.events_digest",
    "transactions.events.digest",
    "transactions.events.events.event_type",
    "transactions.events.events.sender",
    "transactions.events.events.contents",
  ],
};

const blast = mainnet.packages.launchpad.originalPackageId + "::events::";
const native = new Map<string, Venue>([
  [pump + "::curve::CurveCreated", "suipump"],
  [pump + "::curve::TokensPurchased", "suipump"],
  [pump + "::curve::TokensSold", "suipump"],
  [pump + "::curve::GraduatedToCetus", "suipump"],
  [popular + "::curve::Created", "popular"],
  [popular + "::curve::Traded", "popular"],
  [popular + "::graduation::Graduated", "popular"],
]);
const launchpad = new Set([
  "LaunchCreated",
  "LaunchShared",
  "OpeningRoundSettled",
  "Migrated",
  "Bought",
  "Sold",
]);

function origin(type: string) {
  if (type.startsWith(blast) && launchpad.has(type.slice(blast.length).split("<", 1)[0]))
    return "blast";
  return native.get(type);
}

type Entry = { venue: Venue; index: number; type: string; sender: string; bcs: string };
type Transaction = { position: number; digest: string; events: Entry[] };
export type MarketFrame = {
  version: 2;
  kind: "market";
  chain: string;
  checkpoint: string;
  timestampMs: number;
  complete: boolean;
  transactions: Transaction[];
};

function verify(tx: GrpcTypes.ExecutedTransaction, proof: GrpcTypes.CheckpointedTransactionInfo) {
  if (
    !tx.digest ||
    tx.digest !== proof.transaction ||
    !tx.effects?.digest ||
    tx.effects.digest !== proof.effects ||
    typeof tx.effects.status?.success !== "boolean"
  )
    throw new Error("Missing execution evidence");
  if (tx.effects.eventsDigest || tx.events) {
    if (
      !tx.events?.digest ||
      tx.events.digest !== tx.effects.eventsDigest ||
      !tx.events.events.length
    )
      throw new Error("Missing event evidence");
  }
  return tx.effects.status.success;
}

function matching(entry: GrpcTypes.Event) {
  const type = entry.eventType;
  if (!type) throw new Error("Missing type");
  const venue = origin(type);
  if (!venue) return;
  const sender = entry.sender;
  const bytes = entry.contents?.value;
  if (!sender || !SUI_OBJECT_ID_PATTERN.test(sender) || !bytes?.length)
    throw new Error("Missing market event");

  return { type, venue, bytes, sender };
}

function requiredDigest(tx: GrpcTypes.ExecutedTransaction) {
  if (!tx.digest || !isValidTransactionDigest(tx.digest)) throw new Error("Invalid digest");
  return tx.digest;
}

const limit = 1024 * 1024;
function select(
  transactions: GrpcTypes.ExecutedTransaction[],
  manifest: GrpcTypes.CheckpointedTransactionInfo[],
) {
  let budget = limit;
  const selected: Transaction[] = [];
  for (const [position, tx] of transactions.entries()) {
    if (!verify(tx, manifest[position]) || !tx.events) continue;
    const events: Entry[] = [];
    for (const [index, entry] of tx.events.events.entries()) {
      const match = matching(entry);
      if (!match) continue;
      const { type, venue, bytes, sender } = match;
      budget -= type.length + bytes.length + 128;
      if (budget < 0 || type.length > 4096) return;
      events.push({ venue, index, type, sender, bcs: Buffer.from(bytes).toString("base64") });
    }
    if (events.length) {
      selected.push({ position, digest: requiredDigest(tx), events });
    }
  }
  return selected;
}

// Consistency checks on a trusted HTTPS Sui fullnode response. This process
// does not run a light client or independently validate quorum signatures.
export function checkpointFrame(checkpoint: GrpcTypes.Checkpoint, expected: bigint): MarketFrame {
  const { summary, contents, digest, transactions, sequenceNumber } = checkpoint;
  if (
    !digest ||
    !summary?.previousDigest ||
    !summary.timestamp ||
    sequenceNumber !== expected ||
    !Number.isSafeInteger(Number(expected)) ||
    expected <= 0n ||
    !contents?.digest ||
    contents.digest !== summary.contentDigest ||
    !contents.transactions.length ||
    contents.transactions.length !== transactions.length
  )
    throw new Error("Invalid checkpoint");
  const { seconds, nanos } = summary.timestamp;
  const timestampMs = Number(seconds) * 1000 + Math.floor(nanos / 1e6);
  if (!Number.isSafeInteger(timestampMs) || nanos < 0 || nanos >= 1e9)
    throw new Error("Invalid time");
  const selected = select(transactions, contents.transactions);
  return {
    version: 2,
    kind: "market",
    chain: mainnet.chainIdentifier,
    checkpoint: String(expected),
    timestampMs,
    complete: selected !== undefined,
    transactions: selected ?? [],
  };
}

export function signedBody(frame: MarketFrame, signingKey: string) {
  const encode = (value: MarketFrame) => {
    const text = JSON.stringify(value);
    const mac = createHmac("sha256", signingKey)
      .update("launch-v1\n")
      .update(text)
      .digest("base64");
    return JSON.stringify({ frame: text, mac });
  };
  const body = encode(frame);
  return Buffer.byteLength(body) <= limit
    ? body
    : encode({ ...frame, complete: false, transactions: [] });
}
