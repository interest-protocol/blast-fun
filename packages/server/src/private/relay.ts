import { observeMetric } from "@blast/core/lib/metrics.ts";
import { bondingOriginAudit } from "@blast/core/modules/backend-api/bonding-origin-audit.ts";
import { privateBodyDeadlineMs } from "@blast/core/modules/backend-api/private-body.ts";
import { frontendClientAddress, SHARED_RENDER_ADDRESS } from "@blast/core/modules/backend-api/frontend-ingress.ts";
import {
  privateRoute,
  type PrivatePurpose,
} from "@blast/core/modules/backend-api/private-routes.ts";
import { stripPrivateHeaders } from "@blast/core/modules/backend-api/private-gateway.ts";
import { callBackend } from "@blast/core/modules/backend-api/relay-client.ts";
import { APP_HOME_LAUNCHES_WINDOW, appHomeReadPaths, appHomeSchema, DEV_HOME_BOARD_MAX_BYTES, isLiveLaunchesBoard } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_TRENDING_SEED_VOLUME_PARAM, isLiveTrendingSeed } from "@blast/core/modules/social/contracts/home-trending-seed.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { relayConfig, type RelayConfig, type RelayUpstream } from "@blast/server/private/relay-config.ts";

type Dependencies = Readonly<{
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  clientAddress?: (request: Request) => string | null;
}>;

type BoardDeadline = Readonly<{ headersMs: number; totalMs: number }>;
// A response that has started can use more of Home's 1 s first-render budget.
const FIRST_RENDER_DEADLINE: BoardDeadline = { headersMs: 650, totalMs: 900 };
// On canonical Dev a cold connection can take more than 650 ms. Keep the
// authoritative Launches read within the same 900 ms cap instead of starting
// a second cold connection to a different board just before the seed expires.
const LAUNCHES_FIRST_RENDER: BoardDeadline = { headersMs: FIRST_RENDER_DEADLINE.totalMs, totalMs: FIRST_RENDER_DEADLINE.totalMs };
// A browser refresh has no first-render budget, so it waits longer for the board (ours): a slow publisher
// then does not swap in the legacy board, whose columns can differ. Still well inside the 30 s refresh.
const REFRESH_DEADLINE: BoardDeadline = { headersMs: 3_000, totalMs: 5_000 };

function publishedHomeBoard(url: URL) {
  if (isLiveLaunchesBoard(url)) return "launches";
  if (isLiveTrendingSeed(url) || isLiveTrendingSeed(url, false, true)) return "trending";
  return null;
}

/**
 * The publisher board a read takes first on Dev: both boards for a server render, and Launches for the
 * browser too. The first frame and the live lanes come from that board, and the shared API's can list
 * other coins (it listed no Graduating curve while the lanes listed 13), which emptied the lane on every
 * browser refresh until the lanes filled it again. A browser refresh keeps the Dev API's rate limit: its
 * 429 is the answer, never a retry on the shared API, and the board already on screen stays.
 */
function publisherBoardFor(url: URL, purpose: PrivatePurpose): "launches" | "trending" | null {
  const board = publishedHomeBoard(url);
  return purpose === "ssr-read" || board === "launches" ? board : null;
}

function boardDeadline(purpose: PrivatePurpose, board: "launches" | "trending", legacyFallback: boolean): BoardDeadline {
  if (purpose !== "ssr-read") return REFRESH_DEADLINE;
  return board === "launches" && legacyFallback ? LAUNCHES_FIRST_RENDER : FIRST_RENDER_DEADLINE;
}

function unavailable(): Response {
  return Response.json(
    { error: { code: "service_unavailable" } },
    {
      status: 503,
      headers: { "Cache-Control": "private, no-store", "Retry-After": "5" },
    },
  );
}

function upstream(config: RelayConfig): RelayUpstream | null {
  if (config.apiOrigin === null || config.gatewaySecret === null) return null;
  return { origin: config.apiOrigin, secret: config.gatewaySecret };
}

async function readDevHomeBoard(
  boardType: "launches" | "trending",
  requestSignal: AbortSignal,
  call: (signal: AbortSignal) => Promise<Response>,
  deadline: BoardDeadline,
  strict = false,
): Promise<Response | null> {
  const startedAt = performance.now();
  const headersDeadline = new AbortController();
  const headersTimer = setTimeout(() => headersDeadline.abort(), deadline.headersMs);
  const signal = AbortSignal.any([requestSignal, headersDeadline.signal, AbortSignal.timeout(deadline.totalMs)]);
  let status: number | undefined;
  let outcome = "transport_error";
  let bodyReadAborted = false;
  const board = await call(signal)
    .finally(() => clearTimeout(headersTimer))
    .then(async (response) => {
      status = response.status;
      const published = status === 200 && response.headers.get("x-blast-home-source") === "publisher";
      if (!published && status !== 429) {
        outcome = "unpublished";
        await response.body?.cancel().catch(() => undefined);
        return null;
      }
      outcome = published ? "published" : "limited";
      if (!response.body) {
        if (!published || !strict) return response;
        outcome = "invalid_body";
        return null;
      }
      const text = await readBoundedText(response, DEV_HOME_BOARD_MAX_BYTES, { signal, fatal: true }).catch(() => null);
      bodyReadAborted = text === null && signal.aborted;
      if (published && (text === null || (strict && !validPublishedHomeBoard(text)))) {
        outcome = "invalid_body";
        return null;
      }
      return new Response(text, { status, headers: response.headers });
    })
    .catch(() => null);
  if ((!board || bodyReadAborted) && signal.aborted) outcome = requestSignal.aborted ? "cancelled" : "timeout";
  observeMetric("social.home.publisher_read", {
    board: boardType,
    outcome,
    status,
    durationMs: Math.round(performance.now() - startedAt),
  }, { sampleRate: board?.ok ? 0.1 : 1 });
  return board;
}

/** A bounded same-origin adapter: it owns transport only, never session or business decisions. */
export function privateBackendRelay(
  config: RelayConfig,
  dependencies: Dependencies = {},
) {
  return async (
    request: Request,
    purpose: PrivatePurpose = "browser",
  ): Promise<Response> => {
    try {
      const source = new URL(request.url);
      const contract = privateRoute(request.method, source.pathname, purpose);
      if (!contract)
        return Response.json({ error: { code: "not_found" } }, { status: 404 });
      if (request.headers.has("x-blast-partner-key"))
        return Response.json(
          { error: { code: "private_gateway_forbidden" } },
          { status: 403 },
        );
      const ip = (
        dependencies.clientAddress ??
        ((incoming) => frontendClientAddress(incoming, config.ingress))
      )(request);
      if (!ip) return unavailable();
      const target = upstream(config);
      const namespace = config.quotaNamespace;
      if (!target || namespace === null) return unavailable();
      if (source.origin !== config.siteOrigin) return unavailable();
      const body = await readBody(request, contract.maxBodyBytes);
      const headers = new Headers(request.headers);
      stripPrivateHeaders(headers);
      // Gzip on the Vercel-to-Render hop; the relay client decodes it and drops
      // the upstream encoding and length before the answer leaves.
      headers.set("accept-encoding", "gzip");
      const call = (
        destination: RelayUpstream,
        outgoing: Headers,
        timeoutMs: number,
        signal = request.signal,
        signingNamespace = namespace,
        outgoingUrl: URL = source,
      ) => callBackend({
        url: new URL(outgoingUrl.pathname + outgoingUrl.search, destination.origin),
        method: request.method,
        headers: outgoing,
        body,
        signing: {
          scheme: "private",
          secret: destination.secret,
          context: { namespace: signingNamespace, purpose, siteOrigin: config.siteOrigin, ip },
        },
        signal,
        timeoutMs,
        // Owners retain redirect policy; transport never follows with signed credentials.
        redirect: "manual",
        cache: "no-store",
        fetch: bondingOriginAudit(request, dependencies.fetch, config.bondingAuditScope !== undefined),
      });
      const sharedTimeoutMs = (contract.workBudgetMs ?? 30_000) + 5_000;
      const { devHomeBoard } = config;
      const boardType = devHomeBoard ? publisherBoardFor(source, purpose) : null;
      if (boardType && devHomeBoard) {
        const deadline = boardDeadline(purpose, boardType, devHomeBoard.legacyFallback);
        const board = await readDevHomeFirst(
          boardType,
          devHomeBoard,
          request,
          deadline,
          (signal, url) => call(devHomeBoard, new Headers({ "accept-encoding": "gzip" }), deadline.totalMs, signal, devHomeBoard.namespace, url),
          () => call(target, headers, sharedTimeoutMs, request.signal, namespace, new URL(appHomeReadPaths(APP_HOME_LAUNCHES_WINDOW).legacy, source)),
        );
        if (board) return board;
      }
      return await call(target, headers, sharedTimeoutMs);
    } catch (error) {
      return error instanceof Response ? error : unavailable();
    }
  };
}

/**
 * The Dev publisher's board first. On the dev branch a Launches miss reads the
 * shared API's legacy board once, because the shared API answers 400 to the
 * richer Home URLs; anything else falls through to the caller's shared read.
 */
async function readDevHomeFirst(
  boardType: "launches" | "trending",
  devHomeBoard: NonNullable<RelayConfig["devHomeBoard"]>,
  request: Request,
  deadline: BoardDeadline,
  callPublisher: (signal: AbortSignal, url: URL) => Promise<Response>,
  callLegacy: () => Promise<Response>,
): Promise<Response | null> {
  const publisherUrl = new URL(request.url);
  if (boardType === "trending") publisherUrl.searchParams.set(HOME_TRENDING_SEED_VOLUME_PARAM, "1");
  const legacyFallback = boardType === "launches" && devHomeBoard.legacyFallback && request.method === "GET";
  const board = await readDevHomeBoard(boardType, request.signal, (signal) => callPublisher(signal, publisherUrl), deadline, legacyFallback);
  if (board || !legacyFallback) return board;
  request.signal.throwIfAborted();
  return await callLegacy();
}

function validPublishedHomeBoard(text: string): boolean {
  try {
    const board = appHomeSchema.safeParse(JSON.parse(text));
    return board.success && board.data.window === APP_HOME_LAUNCHES_WINDOW;
  } catch {
    return false;
  }
}

/** A config that does not parse answers 503, as a missing upstream does. */
function configuredRelay(dependencies: Dependencies = {}): ReturnType<typeof privateBackendRelay> | null {
  try {
    return privateBackendRelay(relayConfig(), dependencies);
  } catch {
    return null;
  }
}

export async function backendPrivateRequest(request: Request): Promise<Response> {
  return (await configuredRelay()?.(request)) ?? unavailable();
}

export async function backendPrivateServerRead(request: Request): Promise<Response> {
  return (await configuredRelay()?.(request, "ssr-read")) ?? unavailable();
}

/** A server read for a shared page copy's render, which has no visitor (`SHARED_RENDER_ADDRESS`). */
export async function backendSharedPageServerRead(request: Request): Promise<Response> {
  return (await configuredRelay({ clientAddress: () => SHARED_RENDER_ADDRESS })?.(request, "ssr-read")) ?? unavailable();
}

async function readBody(
  request: Request,
  maximum: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = () =>
    Response.json({ error: { code: "body_too_large" } }, { status: 413 });
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maximum))
    throw tooLarge();
  if (!request.body) return new Uint8Array();
  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(privateBodyDeadlineMs(maximum)),
  ]);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const cancel = () => {
    void reader.cancel(signal.reason).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const next = await reader.read();
      signal.throwIfAborted();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maximum) {
        void reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(next.value);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
