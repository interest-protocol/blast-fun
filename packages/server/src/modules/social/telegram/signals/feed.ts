import { setTimeout as delay } from "node:timers/promises";

import { SuiGrpcClient, type GrpcTypes } from "@mysten/sui/grpc";

import { checkpointFrame, readMask, signedBody, type MarketFrame } from "./feed-frame.ts";
import { mainnet } from "./source-codec.ts";

type Environment = Readonly<Record<string, string | undefined>>;
type Deliver = (frame: MarketFrame, signal: AbortSignal) => Promise<void>;
type Download = (cursor: bigint, signal: AbortSignal) => Promise<GrpcTypes.Checkpoint>;

function fresh(at: number) {
  const age = Date.now() - at;
  return age >= -1000 && age < 12000;
}

export function loopbackRelay(env: Environment): Deliver {
  const port = env.BLAST_TELEGRAM_MARKET_PORT;
  const token = env.BLAST_TELEGRAM_MARKET_TOKEN;
  const signingKey = env.BLAST_TELEGRAM_MARKET_SIGNING_KEY;
  if (
    !port ||
    !/^[1-9]\d{0,4}$/.test(port) ||
    Number(port) > 65535 ||
    !token ||
    !/^[!-~]{1,4096}$/.test(token) ||
    !signingKey ||
    signingKey === token ||
    !/^[a-f0-9]{64}$/i.test(signingKey)
  )
    throw new Error("Missing market relay settings");
  const url = "http://127.0.0.1:" + port + "/internal/telegram/market";
  const headers = { authorization: "Bearer " + token, "content-type": "application/json" };
  return async (frame, signal) => {
    const body = signedBody(frame, signingKey);
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      if (!fresh(frame.timestampMs)) throw new Error("Expired checkpoint");
      const response = await fetch(url, {
        method: "POST",
        body,
        headers,
        signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
        redirect: "error",
        credentials: "omit",
      });
      await response.body?.cancel();
      if (response.status === 202) return;
      if (response.status !== 503 || attempt === 1) throw new Error("Market frame rejected");
      await delay(200, undefined, { signal });
    }
  };
}

// A single ordered lane for reconnects, repairs and live messages. If a repair
// is unavailable, the receiver observes the actual jump and resets its windows.
export function orderedFeed(download: Download, deliver: Deliver) {
  let previous: { cursor: bigint; digest: string; timestampMs: number } | undefined;
  async function send(cursor: bigint, checkpoint: GrpcTypes.Checkpoint, signal: AbortSignal) {
    signal.throwIfAborted();
    const frame = checkpointFrame(checkpoint, cursor);
    if (!fresh(frame.timestampMs) || (previous && frame.timestampMs < previous.timestampMs))
      throw new Error("Invalid checkpoint age");
    if (
      previous &&
      cursor === previous.cursor + 1n &&
      previous.digest !== checkpoint.summary?.previousDigest
    )
      throw new Error("Broken checkpoint link");
    await deliver(frame, signal);
    previous = { cursor, digest: checkpoint.digest!, timestampMs: frame.timestampMs };
  }
  return async (cursor: bigint, checkpoint: GrpcTypes.Checkpoint, signal: AbortSignal) => {
    if (previous && cursor <= previous.cursor) return;
    if (previous && cursor > previous.cursor + 1n && cursor <= previous.cursor + 5n) {
      const abort = AbortSignal.any([signal, AbortSignal.timeout(2200)]);
      const first = previous.cursor + 1n;
      for (let height = first; height < cursor; height++) {
        const missing = await download(height, abort).catch(() => undefined);
        if (!missing) break;
        await send(height, missing, signal);
      }
    }
    await send(cursor, checkpoint, signal);
  };
}

// In addition to time limits, cap the bytes buffered by the gRPC stream
// while the consumer is waiting for its local receiver.
const boundedTransport: typeof fetch = Object.assign(
  async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const response = await fetch(input, { ...init, redirect: "error", credentials: "omit" });
    if (!response.body) return response;
    let remaining = 64 * 1024 * 1024;
    const body = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          remaining -= chunk.byteLength;
          if (remaining < 0) throw new Error("Oversized Sui response");
          controller.enqueue(chunk);
        },
      }),
    );
    return new Response(body, { status: response.status, headers: response.headers });
  },
  fetch,
);

function readCheckpoint(client: SuiGrpcClient): Download {
  return async (cursor, signal) => {
    const { headers, response } = await client.ledgerService.getCheckpoint(
      {
        checkpointId: { oneofKind: "sequenceNumber", sequenceNumber: cursor },
        readMask,
      },
      { abort: signal, timeout: 1400 },
    );
    if (headers["x-sui-chain-id"] !== mainnet.chainIdentifier || !response.checkpoint)
      throw new Error("Unverified repair");
    return response.checkpoint;
  };
}

async function session(
  client: SuiGrpcClient,
  signal: AbortSignal,
  observe: ReturnType<typeof orderedFeed>,
) {
  const controller = new AbortController();
  const close = () => controller.abort();
  const abort = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(24000)]);
  let timer = setTimeout(close, 5000);
  try {
    const call = client.subscriptionService.subscribeCheckpoints({ readMask }, { abort });
    if ((await call.headers)["x-sui-chain-id"] !== mainnet.chainIdentifier)
      throw new Error("Wrong Sui network");
    for await (const { cursor, checkpoint } of call.responses) {
      if (abort.aborted) break;
      if (!cursor || !checkpoint || checkpoint.sequenceNumber !== cursor)
        throw new Error("Missing checkpoint");
      clearTimeout(timer);
      // A stream rotation need not interrupt an already validated local delivery.
      await observe(cursor, checkpoint, signal);
      timer = setTimeout(close, 5000);
    }
  } finally {
    clearTimeout(timer);
    close();
  }
}

export async function runFeed(
  baseUrl: string,
  signal: AbortSignal,
  deliver: Deliver,
  restart: () => void,
) {
  const client = new SuiGrpcClient({
    baseUrl,
    network: "mainnet",
    format: "text",
    fetch: boundedTransport,
  });
  let failures = 0;
  const observe = orderedFeed(readCheckpoint(client), async (frame, abort) => {
    await deliver(frame, abort);
    failures = 0;
  });
  while (!signal.aborted) {
    try {
      await session(client, signal, observe);
    } catch {
      if (signal.aborted) return;
    }
    if (signal.aborted) return;
    restart();
    const wait = Math.min(10000, 300 * 2 ** Math.min(6, failures++));
    await delay(wait, undefined, { signal }).catch(() => undefined);
  }
}
