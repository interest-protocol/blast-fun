import { ANALYTICS_OVERVIEW_PATH } from "@blast/core/modules/backend-api/analytics-routes.ts";
import { attestClientAddress } from "@blast/core/lib/web-security/client-address.ts";
import { ingressAddress } from "@blast/core/lib/web-security/ingress.ts";
import { cronRoute } from "@blast/core/modules/backend-api/cron-routes.ts";
import {
  INTERNAL_READ_PREFIX,
  stripGatewayHeaders,
  verifyGatewayRequest,
  type GatewayContext,
} from "@blast/core/modules/backend-api/gateway.ts";
import {
  HOLDER_HISTORY_WAIT_MS,
  readsHolderHistory,
} from "@blast/core/modules/backend-api/holder-history.ts";
import {
  OPERATOR_METHODS,
  operatorRoute,
} from "@blast/core/modules/backend-api/operator-routes.ts";
import { privateRoute } from "@blast/core/modules/backend-api/private-routes.ts";
import { bearerMatches } from "@blast/server/lib/bearer.ts";
import { readBody } from "./body.ts";
import { privateWorkBudget } from "./budgets.ts";
import { unauthorizedCron } from "./cron.ts";

import { TRANSPORT_LIMITS, type BackendHttpOptions } from "./contracts.ts";
import { operatorRefusal, refusal } from "./responses.ts";

export type RequestTarget = Exclude<ReturnType<typeof requestTarget>, Response>;

/** Classify and authenticate capabilities before any transport admission or owner work. */
export function requestTarget(request: Request, options: BackendHttpOptions) {
  const { pathname: path, search } = new URL(request.url);
  if (exceedsHeaderLimit(request)) {
    return refusal(431, "headers_too_large");
  }
  if (path.startsWith("//")) {
    return refusal(400, "invalid_target");
  }
  const cronContract = cronRoute(request.method, path);
  const privateContract =
    privateRoute(request.method, path, "browser") ?? privateRoute(request.method, path, "ssr-read");
  const privateProof = [...request.headers.keys()].some((name) =>
    name.startsWith("x-blast-private-"),
  );
  if (privateContract || privateProof) {
    if (!privateContract || !options.privateApi || !privateProof) {
      return refusal(403, "private_gateway_forbidden");
    }
    return {
      kind: "private",
      path,
      contract: privateContract,
      api: options.privateApi,
      budget: privateWorkBudget(privateContract, options.maxPrivateWorkMs),
    } as const;
  }
  if (cronContract) {
    return options.cronApi && bearerMatches(request, options.cronSecret)
      ? ({
          kind: "cron",
          path,
          contract: cronContract,
          api: options.cronApi,
          budget: cronContract.workBudgetMs,
        } as const)
      : unauthorizedCron();
  }
  if (path === ANALYTICS_OVERVIEW_PATH) {
    return analyticsTarget(request, path, search, options);
  }
  if (path === "/api/admin" || path.startsWith("/api/admin/")) {
    const operator = operatorTarget(request, path, options);
    return operator instanceof Response
      ? operator
      : ({
          kind: "operator",
          path,
          operator,
          budget: operator.workBudgetMs,
        } as const);
  }
  return readOnly(request) ? readTarget(path) : refusal(405, "read_only");
}

/** Only the web app's own relay gets longer for a coin's holder history: its path needs a gateway proof. */
function readTarget(path: string) {
  const slow = path.startsWith(`${INTERNAL_READ_PREFIX}/`) && readsHolderHistory(path);
  return {
    kind: "read",
    path,
    budget: slow ? HOLDER_HISTORY_WAIT_MS.transport : undefined,
  } as const;
}

function analyticsTarget(
  request: Request,
  path: string,
  search: string,
  options: BackendHttpOptions,
) {
  if (!options.analyticsOverview) {
    return refusal(404, "not_found");
  }
  if (request.method !== "GET" || !readOnly(request)) {
    return refusal(405, "method_not_allowed");
  }
  if (search) {
    return refusal(400, "invalid_parameters");
  }
  if (!bearerMatches(request, options.analyticsOverview.token)) {
    return refusal(401, "analytics_access_required");
  }
  return { kind: "analytics", path, api: options.analyticsOverview, budget: undefined } as const;
}

function operatorTarget(request: Request, path: string, options: BackendHttpOptions) {
  if (!OPERATOR_METHODS.has(request.method)) {
    return refusal(405, "method_not_allowed");
  }
  const operator = operatorRoute(path)?.route;
  if (!operator) {
    return operatorRefusal(404, "Not found");
  }
  if (operator.auth === "operator" && !bearerMatches(request, options.adminToken)) {
    return operatorRefusal(401, "Unauthorized");
  }
  // The v1 proof authenticates a read relay, never an operator or a write capability.
  if (request.headers.has("x-blast-gateway-signature")) {
    return refusal(403, "gateway_forbidden");
  }
  if (operator.auth === "login-admission") {
    return options.authorizeLoginAdmission
      ? (options.authorizeLoginAdmission(request) ?? operator)
      : refusal(403, "private_gateway_forbidden");
  }
  return operator;
}

export async function authenticate(
  request: Request,
  peer: string | null,
  options: BackendHttpOptions,
  signal: AbortSignal,
  operator: boolean,
) {
  const suppliedGateway = request.headers.has("x-blast-gateway-signature");
  const firstPartyRead = new URL(request.url).pathname.startsWith(INTERNAL_READ_PREFIX + "/");
  // Partner proofs keep the primary namespace; an extra site relays first-party reads only.
  const namespaces = [
    options.namespace,
    ...(firstPartyRead ? (options.extraSites ?? []).map((site) => site.namespace) : []),
  ];
  let gateway: GatewayContext | null = null;
  for (const namespace of suppliedGateway ? namespaces : []) {
    gateway ??= verifyGatewayRequest(request, options.gatewaySecret, namespace);
  }
  if (!gateway && (suppliedGateway || firstPartyRead)) {
    return refusal(403, "gateway_forbidden");
  }
  signal.throwIfAborted();
  const peerIp = ingressAddress(request, peer, options.ingress ?? { mode: "direct" });
  const client = attestClientAddress(gateway ? gateway.ip : peerIp);
  if (!peerIp || !client) {
    throw new Error("Client identity is unavailable.");
  }
  const headers = new Headers(request.headers);
  stripGatewayHeaders(headers);
  const bytes = operator
    ? await readBody(
        request,
        TRANSPORT_LIMITS.adminBodyBytes,
        AbortSignal.any([signal, AbortSignal.timeout(TRANSPORT_LIMITS.deadlineMs)]),
        "operator",
      )
    : null;
  const body = bytes?.byteLength ? bytes : null;
  if (body && request.method === "GET") {
    throw refusal(405, "body_not_allowed");
  }
  return {
    request: new Request(request.url, {
      method: request.method,
      headers,
      body,
      signal,
    }),
    gatewayAuthenticated: !!gateway,
    gateway: gateway ?? undefined,
    client,
  };
}

function exceedsHeaderLimit(request: Request): boolean {
  const encoder = new TextEncoder();
  let bytes = encoder.encode(request.url).byteLength;
  for (const [name, value] of request.headers) {
    bytes += encoder.encode(name).byteLength + encoder.encode(value).byteLength + 4;
    if (bytes > TRANSPORT_LIMITS.headerBytes) {
      return true;
    }
  }
  return bytes > TRANSPORT_LIMITS.headerBytes;
}

function readOnly(request: Request): boolean {
  return (
    ["GET", "HEAD", "OPTIONS"].includes(request.method) &&
    !request.headers.has("transfer-encoding") &&
    Number(request.headers.get("content-length") ?? 0) === 0
  );
}
