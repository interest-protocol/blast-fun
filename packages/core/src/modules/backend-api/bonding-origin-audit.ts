import { randomUUID } from "node:crypto";
import { recordMetric } from "../../lib/metrics.ts";
import type { BackendFetch } from "./relay-client.ts";

const auditPattern = /^bdetails-(control|candidate|priority)-(?:prime|[0-9]{2})-[a-z0-9]{6}$/;
const auditReferer = "https://dev.blast.fun/bonding?bonding_details_probe=";
const auditHeader = "x-blast-internal-bonding-run";

export function bondingAuditRun(value: unknown): string | undefined {
  return typeof value === "string" && auditPattern.test(value)
    ? value
    : undefined;
}

/** Propagate a bounded dev run label to the outbound fetch observer, never to the API. */
export function bondingAuditHeaders(headers: Headers, run: string): Headers {
  const outgoing = new Headers(headers);
  outgoing.set(auditHeader, run);
  return outgoing;
}

export function bondingBrowserAuditRun(request: Request): string | undefined {
  if (request.headers.has(auditHeader)) return;
  const referer = request.headers.get("referer");
  return bondingAuditRun(referer?.startsWith(auditReferer) ? referer.slice(auditReferer.length) : undefined);
}

export function bondingOriginAudit(
  request: Request,
  fetcher: BackendFetch | undefined,
  enabled: boolean,
): BackendFetch | undefined {
  if (!enabled || request.method !== "GET") return fetcher;
  const serverRun = bondingAuditRun(request.headers.get(auditHeader));
  const run = serverRun ?? bondingBrowserAuditRun(request);
  if (!run) return fetcher;
  const url = new URL(request.url);
  const read = url.pathname.startsWith("/api/launchpad/launch-details/") ? "details"
    : url.pathname !== "/api/launchpad/discovery" ? null
      : url.search === "?catalog=featured" ? "featured"
        : url.search === "?catalog=bonding&sort=progress&q=&limit=12" ? "catalog" : null;
  if (!read) return fetcher;
  const via = serverRun ? "document" : "browser";

  return async (input, init) => {
    const start = performance.now();
    const dispatchId = randomUUID();
    const originHost = new URL(input instanceof Request ? input.url : input).hostname;
    const fields = { run, read, via, dispatchId, originHost };
    recordMetric("bonding.origin_audit", { ...fields, phase: "dispatch" });
    try {
      const response = await (fetcher ?? fetch)(input, { ...init, cache: "no-store" });
      recordMetric("bonding.origin_audit", {
        ...fields, phase: "reply", status: response.status, durationMs: Math.round(performance.now() - start),
        renderReceipt: response.headers.has("rndr-id"),
      });
      return response;
    } catch (error) {
      recordMetric("bonding.origin_audit", { ...fields, phase: "error", durationMs: Math.round(performance.now() - start) });
      throw error;
    }
  };
}
