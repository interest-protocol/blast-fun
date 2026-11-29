import { observeMetric } from "@blast/core/lib/metrics.ts";
import { boundedText } from "@blast/server/modules/launchpad-telemetry/http.ts";
import { parsePageTiming } from "#web/lib/live-stream/page-timing.ts";
import { parseTimingReport } from "#web/lib/live-stream/live-timing.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_CHARS = 2_048;
const BODY_DEADLINE_MS = 5_000;
/**
 * Vercel's continent code for the requester (`x-vercel-ip-continent`). The
 * board splits each hop by continent, and a continent is as fine as
 * this goes: no country, city or address is read or logged. An unknown or
 * unset value becomes `unknown`, so the label stays one of eight values and
 * the metric's series count stays bounded.
 */
const CONTINENTS = new Set(["AF", "AN", "AS", "EU", "NA", "OC", "SA"]);

export function continent(request: Request): string {
  const value = request.headers.get("x-vercel-ip-continent")?.toUpperCase() ?? "";
  return CONTINENTS.has(value) ? value : "unknown";
}

/** One sampled tab's minute of hop timing (`live-timing.ts`), logged as one metric line. */
export async function POST(request: Request): Promise<Response> {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_CHARS) return new Response(null, { status: 413 });
  const read = await boundedText(request, MAX_BODY_CHARS, BODY_DEADLINE_MS);
  if ("refused" in read) return new Response(null, { status: read.refused });
  let body: unknown = null;
  try {
    body = JSON.parse(read.text);
  } catch { /* refused below */ }
  const visit = parsePageTiming(body);
  if (visit) {
    const fields: Record<string, string | number | boolean> = {
      page: visit.page,
      continent: continent(request),
      left_before_ready: visit.ready_ms === null,
    };
    if (visit.ready_ms !== null) fields.ready_ms = visit.ready_ms;
    if (visit.worst_age_ms !== null) fields.worst_age_ms = visit.worst_age_ms;
    if (visit.interaction_ms !== null) fields.interaction_ms = visit.interaction_ms;
    observeMetric("page.timing", fields);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  const report = parseTimingReport(body);
  if (!report) return new Response(null, { status: 400 });
  const fields: Record<string, string | number> = { transport: report.transport, continent: continent(request) };
  if (report.offset_rtt_ms !== null) fields.offset_rtt_ms = report.offset_rtt_ms;
  for (const [segment, stats] of Object.entries(report.hops)) {
    fields[`${segment}_n`] = stats.n;
    fields[`${segment}_p50`] = stats.p50;
    fields[`${segment}_p95`] = stats.p95;
  }
  observeMetric("live.timing", fields);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
