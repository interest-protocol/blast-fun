import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { isValidTransactionDigest } from "@mysten/sui/utils";
import { z } from "zod";

import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

import { freshMarketTime } from "./schema.ts";
import { mainnet, observe } from "./source-codec.ts";
import { createProjection, type Row } from "./source-project.ts";
import type { MarketEvent } from "./types.ts";

export type MarketBatch = {
  checkpoint: number;
  at: number;
  complete: boolean;
  gap: boolean;
  events: MarketEvent[];
};

type Options = {
  token: string;
  signingKey: string;
  baseUrl?: string;
  previous?: number;
  accept: (batch: MarketBatch) => Promise<void>;
};

const maxBytes = 1024 * 1024;
const sequence = z.int().nonnegative();
const envelope = z.strictObject({ frame: z.string(), mac: z.string().length(44) });
const event = z.object({
  index: sequence,
  venue: z.string(),
  type: z.string().max(4096),
  sender: z.string().regex(SUI_OBJECT_ID_PATTERN),
  bcs: z.base64(),
});
const frame = z.object({
  version: z.literal(2),
  kind: z.literal("market"),
  chain: z.literal(mainnet.chainIdentifier),
  checkpoint: z
    .string()
    .regex(/^[1-9]\d{0,15}$/)
    .transform(Number)
    .pipe(sequence),
  timestampMs: sequence,
  complete: z.boolean(),
  transactions: z.array(
    z.object({
      position: sequence,
      digest: z.string().max(44).refine(isValidTransactionDigest),
      events: z.array(event).min(1),
    }),
  ),
});

async function read(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing body");
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return;
    }
    parts.push(value);
  }
  return envelope.parse(JSON.parse(Buffer.concat(parts).toString("utf8")));
}

function attribute(row: Row, buys: Map<string, Row>) {
  if (row.venue === "blast") {
    if (row.kind === "buy") buys.set(row.launchId, row);
    // The opening pot is a collective purchase. Its sender is the settler.
    const buy = buys.get(row.launchId);
    if (row.settled && buy) delete buy.wallet;
  }
}
function appendTransaction(
  tx: z.output<typeof frame>["transactions"][number],
  data: z.output<typeof frame>,
  rows: Row[],
) {
  let index = -1;
  const buys = new Map<string, Row>();
  let malformed = false;
  for (const entry of tx.events) {
    if (entry.index <= index) throw new Error("Duplicate or unordered event");
    index = entry.index;
    try {
      const value = observe(entry);
      if (!value) continue;
      const row: Row = {
        ...value,
        id: tx.digest + ":" + index,
        at: data.timestampMs,
        checkpoint: data.checkpoint,
      };
      attribute(row, buys);
      rows.push(row);
    } catch {
      malformed = true;
    }
  }

  if (malformed) for (const buy of buys.values()) delete buy.wallet;
  return !malformed;
}

function decode(data: z.output<typeof frame>) {
  let complete = data.complete;
  const rows: Row[] = [];
  const digests = new Set<string>();
  let position = -1;
  for (const tx of data.transactions) {
    if (tx.position <= position || digests.has(tx.digest))
      throw new Error("Duplicate or unordered transaction");
    digests.add(tx.digest);
    position = tx.position;
    if (!appendTransaction(tx, data, rows)) complete = false;
  }
  return { complete, rows };
}

const status = (code: number) => new Response(null, { status: code });
const hash = (value: string) => createHash("sha256").update(value).digest();

// Single ordered consumer for the dedicated private Infra endpoint. A caller
// must reset window state on gaps and keep incomplete observations out of paper jobs.
export function createMarketSource({ token, signingKey, accept, previous, baseUrl }: Options) {
  if (!token || token === signingKey || !/^[a-fA-F0-9]{64}$/.test(signingKey))
    throw new Error("Market credentials unavailable");
  const authorization = hash("Bearer " + token);
  const project = createProjection(baseUrl);
  let busy = false;
  let previousAt = 0;
  // Only the most recent uncommitted frame can be retried. Preserve its
  // original projection and bind retries to the authenticated payload.
  let pending: { batch: MarketBatch; mac: string } | undefined;
  async function commit(batch: MarketBatch) {
    await accept(batch);
    previous = batch.checkpoint;
    previousAt = batch.at;
    pending = undefined;
  }

  function inOrder({ checkpoint, timestampMs }: z.output<typeof frame>, mac: string) {
    if (!freshMarketTime(timestampMs) || timestampMs < previousAt) return false;
    if (previous !== undefined && checkpoint <= previous) return false;
    if (!pending) return true;
    if (timestampMs < pending.batch.at || checkpoint < pending.batch.checkpoint) return false;
    return checkpoint !== pending.batch.checkpoint || mac === pending.mac;
  }

  async function processFrame(
    data: z.output<typeof frame>,
    decoded: ReturnType<typeof decode>,
    mac: string,
  ) {
    const { checkpoint, timestampMs: at } = data;
    if (pending && freshMarketTime(pending.batch.at)) {
      const same = checkpoint === pending.batch.checkpoint;
      await commit(pending.batch);
      if (same) return status(202);
    }
    if (!freshMarketTime(at)) return status(409);
    const projection = await project(decoded.rows);
    if (!freshMarketTime(at)) return status(409);
    const complete = decoded.complete && projection.complete;
    const gap = !complete || previous === undefined || checkpoint !== previous + 1;
    pending = { batch: { checkpoint, at, complete, gap, events: projection.events }, mac };
    await commit(pending.batch);
    return status(202);
  }

  return async function receive(request: Request): Promise<Response> {
    if (request.method !== "POST") return status(405);
    if (!timingSafeEqual(hash(request.headers.get("authorization") ?? ""), authorization))
      return status(401);
    if (Number(request.headers.get("content-length")) > maxBytes) return status(413);
    let data: z.output<typeof frame>;
    let decoded: ReturnType<typeof decode>;
    let mac: string;
    try {
      const body = await read(request);
      if (!body) return status(413);
      // Infra signs the original JSON string using the ASCII hex key as-is.
      mac = createHmac("sha256", signingKey)
        .update("launch-v1\n")
        .update(body.frame)
        .digest("base64");
      if (!timingSafeEqual(hash(mac), hash(body.mac))) return status(401);
      const raw = JSON.parse(body.frame);
      // Infra co-delivers v1 launch evidence. Only v2 accounts for every checkpoint.
      if (raw.version === 1 && raw.chain === mainnet.chainIdentifier) return status(202);
      data = frame.parse(raw);
      if (!inOrder(data, mac)) return status(409);
      if (busy) return status(503);
      decoded = decode(data);
    } catch {
      return status(400);
    }
    busy = true;
    try {
      return await processFrame(data, decoded, mac);
    } catch {
      return status(503);
    } finally {
      busy = false;
    }
  };
}
