import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { indexedContinuation } from "./routed-index.ts";
import { z } from "zod";
import { HISTORY_BATCH, HISTORY_RESPONSE, HISTORY_WINDOWS, WINDOW_EVENTS, routedHistorySchema, type RoutedHistory } from "@blast/core/modules/social/contracts/routed-trades.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { createReadCache, sharedLoad, SHARED_READ_TTL_MS, type SharedPublicRead } from "../read-cache.ts";
import { readReceipt, ROUTER_EVENT } from "./reconcile-swap.ts";

// Align closed ranges so a moving head can reconnect to previous reads.
// Width affects efficiency only. Dense windows continue by event cursor.
const WIDTH = 60_000;
const CACHE_MS = 15 * 60_000;
const CAPACITY = 128;
const cursor = z.string().min(1).max(320).regex(/^[A-Za-z0-9+/_-]+={0,2}$/);
const height = z.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1);
const node = z.object({
  transaction: z.object({ effects: z.object({ checkpoint: z.object({ sequenceNumber: height }) }).passthrough() }).passthrough(),
});
const block = z.object({
  pageInfo: z.object({ startCursor: cursor.nullable(), hasPreviousPage: z.boolean() }),
  nodes: z.array(node).max(WINDOW_EVENTS),
});
const response = z.object({
  errors: z.array(z.unknown()).max(0).optional(),
  data: z.object({
    checkpoint: z.object({ sequenceNumber: height }),
    tail: z.object({ nodes: z.array(node).max(1) }),
  }).passthrough(),
});

type RequestPage = { upper: number; before: string | null; continuation?: boolean; small?: boolean };
type Window = { upper: number; lower: number };
export type FetchPage = (wallet: string, before: string | null, document?: string) => Promise<unknown>;

function unavailable(): never {
  throw new SocialRouteError("service_unavailable");
}

function parsePage(address: string, params: URLSearchParams): RequestPage {
  const raw = params.get("history");
  const token = params.get("before");
  const parts = token?.split(".") ?? [];
  const top = Number(raw);
  const upper = token ? Number(parts[1]) : top;
  const before = parts[2] ?? null;
  const small = params.get("page") === "1";
  if (params.size !== (token ? 2 : 1) + Number(small) || !height.safeParse(top).success || String(top) !== raw ||
      (token && (parts[0] !== address || parts.length > 3 || !height.safeParse(upper).success ||
        String(upper) !== parts[1] || upper > top || (before !== null && !cursor.safeParse(before).success)))) {
    throw new SocialRouteError("invalid_parameter", { extra: { parameter: "history" } });
  }
  return { upper, before, continuation: token !== null, small };
}

export function historyWindows(upper: number, small = false) {
  const spans: Window[] = [];
  while (upper > 0 && spans.length < (small ? 1 : HISTORY_WINDOWS)) {
    const lower = Math.floor((upper - 1) / WIDTH) * WIDTH;
    spans.push({ upper, lower });
    upper = lower;
  }
  return spans;
}

// Every alias covers (lower, upper]. Only the first window can be a continuation.
// The final one-row probe skips empty stretches without assuming a checkpoint rate.
function documentFor(spans: Window[], fields: string) {
  const filter = 'sender:$wallet,type:"' + ROUTER_EVENT + '"';
  const ranges = spans.map(({ upper, lower }, index) =>
    'p' + index + ':events(last:' + WINDOW_EVENTS + (index ? '' : ',before:$before') +
    ',filter:{' + filter + ',afterCheckpoint:' + lower + ',beforeCheckpoint:' + (upper + 1) + '}){...Rows}');
  return 'query History($wallet:SuiAddress!,$before:String){checkpoint{sequenceNumber} ' + ranges.join(' ') +
    ' tail:events(last:1,filter:{' + filter + ',beforeCheckpoint:' + (spans.at(-1)!.lower + 1) +
    '}){nodes{transaction{effects{checkpoint{sequenceNumber}}}}}} fragment Rows on EventConnection {' + fields + '}';
}

function windowRows(raw: unknown, span: Window, before: string | null) {
  const result = block.safeParse(raw).data;
  if (!result) unavailable();
  const { nodes, pageInfo } = result;
  const next = pageInfo.hasPreviousPage ? pageInfo.startCursor : null;
  if (pageInfo.hasPreviousPage && (!nodes.length || !next || next === before)) unavailable();
  let last = span.upper;
  for (const { transaction } of nodes.reverse()) {
    const cp = transaction.effects.checkpoint.sequenceNumber;
    if (cp <= span.lower || cp > last) unavailable();
    last = cp;
  }
  return { nodes, next };
}

function validateContinuation(request: RequestPage, nodes: z.infer<typeof node>[]) {
  // A dense cursor promises at least one more raw event. The tail
  // probe additionally promises the newest remaining checkpoint.
  if (request.before || request.continuation) {
    const first = nodes[0];
    if (!first || (!request.before && first.transaction.effects.checkpoint.sequenceNumber !== request.upper)) unavailable();
  }
}

function verifiedRanges(raw: unknown, { upper, small }: RequestPage) {
  const data = response.safeParse(raw).data?.data;
  if (!data || data.checkpoint.sequenceNumber < upper) unavailable();
  const spans = historyWindows(upper, small);
  const prior = data.tail.nodes[0]?.transaction.effects.checkpoint.sequenceNumber;
  if (prior && prior > spans.at(-1)!.lower) unavailable();
  return { data, spans, prior };
}

export function historyPage(raw: unknown, address: string, request: RequestPage): RoutedHistory {
  const { data, spans, prior } = verifiedRanges(raw, request);
  let next = prior ? address + "." + prior : null;
  const trades: RoutedHistory["trades"] = [];
  const seen = new Set<string>();
  let checked = 0;
  for (const [i, span] of spans.entries()) {
    const part = windowRows(data["p" + i], span, i ? null : request.before);
    if (i === 0) validateContinuation(request, part.nodes);
    checked += part.nodes.length;
    for (const { transaction } of part.nodes) {
      const row = readReceipt(transaction, address);
      if (!row || seen.has(row.digest)) continue;
      seen.add(row.digest);
      trades.push(row);
    }
    if (part.next) {
      // Do not publish any older window across a hole.
      next = address + "." + span.upper + "." + part.next;
      break;
    }
  }
  return routedHistorySchema.parse({ scope: "single_router_history", through: request.upper,
    address, trades, skipped: checked - trades.length, next });
}

export function historyReader(fetch: FetchPage, fields: string, shared?: SharedPublicRead, now = Date.now, database?: () => ReadableDatabase) {
  const inflight = createReadCache<RoutedHistory>(SHARED_READ_TTL_MS, CAPACITY, now);
  const saved = new Map<string, { page: RoutedHistory; expires: number }>();
  function peek(key: string) {
    const hit = saved.get(key);
    if (hit && hit.expires > now()) return hit.page;
    saved.delete(key);
    return undefined;
  }
  function pack(key: string, first: RoutedHistory): RoutedHistory {
    // Only append already verified, exact successor pages. Never trigger a
    // second upstream read or mutate cached answers while packing a response.
    const result = { ...first, trades: [...first.trades] };
    const seen = new Set([key]);
    const receipts = new Set(first.trades.map(row => row.digest));
    while (seen.size < 8 && result.next && result.trades.length + result.skipped <= HISTORY_RESPONSE - HISTORY_BATCH) {
      const successor = "routed:mainnet:v2:" + result.next;
      if (seen.has(successor)) unavailable();
      const older = peek(successor);
      if (!older || result.trades.length + result.skipped + older.trades.length + older.skipped > HISTORY_RESPONSE) break;
      for (const row of older.trades) {
        if (receipts.has(row.digest)) unavailable();
        receipts.add(row.digest);
      }
      seen.add(successor);
      result.trades.push(...older.trades);
      result.skipped += older.skipped;
      result.next = older.next;
    }
    if (result.next && seen.has("routed:mainnet:v2:" + result.next)) unavailable();
    return result;
  }
  return async (address: string, params: URLSearchParams) => {
    const request = parsePage(address, params);
    const key = (request.small ? "page:" : "") + (request.continuation ? "routed:mainnet:v2:" : "routed:mainnet:v2:head:") + address + "." + request.upper + (request.before ? "." + request.before : "");
    const load = async () => {
      // The first page always verifies the head. Opaque event cursors are
      // provider-specific and cannot be translated to checkpoint offsets.
      if (database && request.continuation && !request.before) {
        const indexed = await indexedContinuation(database, address, request.upper, request.small ? WINDOW_EVENTS : HISTORY_RESPONSE);
        if (indexed) return indexed;
      }
      return historyPage(await fetch(address, request.before,
        documentFor(historyWindows(request.upper, request.small), fields)), address, request);
    };
    let first = peek(key);
    if (!first) {
      let readAt = now();
      first = await inflight.read(key, sharedLoad(shared, key, load, now), (_, started) => { readAt = started; });
      if (saved.size >= CAPACITY) saved.delete(saved.keys().next().value!);
      saved.set(key, { page: first, expires: readAt + CACHE_MS });
    }
    return request.small ? first : pack(key, first);
  };
}
