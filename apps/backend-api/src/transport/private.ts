import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { attestClientAddress } from "@blast/core/lib/web-security/client-address.ts";
import {
  PRIVATE_PROOF_TTL_SECONDS,
  stripPrivateHeaders,
  verifyPrivateBody,
  verifyPrivateEnvelope,
  type VerifiedPrivateProof,
} from "@blast/core/modules/backend-api/private-gateway.ts";
import type { PrivateRouteContract } from "@blast/core/modules/backend-api/private-routes.ts";
import type { PrivateHandler } from "@blast/server/private/handler.ts";
import { boundedPrivateBody } from "./body.ts";
import type { TrustedSite } from "./contracts.ts";

export type PrivateApi = Readonly<{
  siteOrigin: string;
  /** Other trusted sites; each envelope must match one site's origin and namespace together. */
  extraSites?: readonly TrustedSite[];
  handle: PrivateHandler;
}>;

/** Verify the received bytes, burn a purpose-specific nonce, then restore the frontend URL. */
export async function privateRequest(
  request: Request,
  contract: PrivateRouteContract,
  options: Readonly<{
    redis: RedisCommands;
    namespace: string;
    gatewaySecret: string;
    privateApi: PrivateApi;
    onAuthenticated?: (proof: VerifiedPrivateProof) => Promise<void>;
  }>,
  signal: AbortSignal,
): Promise<Response> {
  const refuse = (status: number, code: string) =>
    Response.json(
      { error: { code } },
      { status, headers: { "Cache-Control": "private, no-store" } },
    );
  const primary = { namespace: options.namespace, siteOrigin: options.privateApi.siteOrigin };
  // A site that does not match the signed origin and namespace is refused before any HMAC.
  let proof: VerifiedPrivateProof | null = null;
  for (const site of [primary, ...(options.privateApi.extraSites ?? [])]) {
    proof ??= verifyPrivateEnvelope(request, options.gatewaySecret, site);
  }
  // The envelope admits only a canonical proof.ip, so a null client here is a broken proof.
  const client = attestClientAddress(proof?.ip ?? null);
  // An extra site's browser request may carry only its own Origin. Any other one, the primary's
  // included, would match the handlers' same-origin check after the rewrite below.
  const origin = request.headers.get("origin");
  const foreignOrigin =
    proof?.siteOrigin !== primary.siteOrigin && origin !== null && origin !== proof?.siteOrigin;
  if (!proof || !client || proof.route.id !== contract.id || foreignOrigin) {
    return refuse(403, "private_gateway_forbidden");
  }
  await options.onAuthenticated?.(proof);
  const body = await boundedPrivateBody(request, contract.maxBodyBytes, signal);
  if (!verifyPrivateBody(body, proof)) {
    return refuse(403, "private_gateway_forbidden");
  }
  const claim = [
    "SET",
    // The verified proof's namespace is its site's own: one site's nonces never touch another's.
    `${proof.namespace}:{partner-quota}:private-replay:${proof.nonce}`,
    "1",
    "NX",
    "EX",
    String(PRIVATE_PROOF_TTL_SECONDS),
  ];
  // NX accepts a proof once however often it is sent: if the lost claim did run, the second one is refused.
  const accepted = await options.redis.execute(claim, { repeatable: true });
  if (accepted !== "OK") {
    return refuse(403, "private_gateway_replayed");
  }
  signal.throwIfAborted();
  const source = new URL(request.url);
  const headers = new Headers(request.headers);
  stripPrivateHeaders(headers);
  headers.delete("host");
  headers.delete("content-length");
  // Handlers check same-origin against the primary site. The proof already names the signing site,
  // so an extra site's request reaches them as the primary's.
  if (proof.purpose === "ssr-read") {
    headers.set("origin", primary.siteOrigin);
    headers.set("sec-fetch-site", "same-origin");
  } else if (headers.get("origin") === proof.siteOrigin) {
    headers.set("origin", primary.siteOrigin);
  }
  const canonical = new Request(primary.siteOrigin + source.pathname + source.search, {
    method: request.method,
    headers,
    signal,
    ...(body.byteLength ? { body } : {}),
  });
  return options.privateApi.handle(canonical, { proof, client });
}
