import { createHash } from "node:crypto";

import { LIVE_TIMING_PATH, parseTimingReport, TIMING_SEGMENTS } from "./live-timing";
import { parsePageTiming } from "./page-timing";

const CONTINENTS = new Set(["AF", "AN", "AS", "EU", "NA", "OC", "SA", "unknown"]);

const BASELINE_REGIONS = new Set(["europe", "asia", "us", "other"]);

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** Project only timing fields. Never forward Vercel's request envelope or raw log text. */
function timingFields(message: unknown) {
  if (typeof message !== "string" || message.length > 2_048) return;
  let fields: Record<string, unknown> | undefined;
  try {
    fields = record(JSON.parse(message));
  } catch {
    return;
  }
  if (!fields || typeof fields.continent !== "string" || !CONTINENTS.has(fields.continent)) return;
  const { continent, metric, region } = fields;
  const geography = typeof region === "string" && BASELINE_REGIONS.has(region)
    ? { continent, region }
    : { continent };
  if (metric === "page.timing") {
    const report = parsePageTiming({
      page: fields.page,
      ready_ms: fields.ready_ms ?? null,
      worst_age_ms: fields.worst_age_ms ?? null,
      interaction_ms: fields.interaction_ms ?? null,
    });
    if (!report) return;
    return { metric, ...geography, ...report, left_before_ready: report.ready_ms === null };
  }
  if (metric !== "live.timing") return;
  const hops: Record<string, { n: unknown; p50: unknown; p95: unknown }> = {};
  for (const name of TIMING_SEGMENTS) {
    const n = fields[`${name}_n`];
    const p50 = fields[`${name}_p50`];
    const p95 = fields[`${name}_p95`];
    if (n !== undefined || p50 !== undefined || p95 !== undefined) hops[name] = { n, p50, p95 };
  }
  const report = parseTimingReport({ transport: fields.transport, offset_rtt_ms: fields.offset_rtt_ms ?? null, hops });
  if (!report) return;
  const samples = Object.fromEntries(Object.entries(report.hops).flatMap(([name, { n, p50, p95 }]) => [
    [`${name}_n`, n], [`${name}_p50`, p50], [`${name}_p95`, p95],
  ]));
  return { metric, ...geography, transport: report.transport, offset_rtt_ms: report.offset_rtt_ms, ...samples };
}

type Stream = { stream: { job: string; environment: string }; values: [string, string][] };

export function timingLogStreams(logs: readonly unknown[], project: string): Stream[] {
  const streams = new Map<string, Stream>();
  for (const value of logs) {
    const log = record(value);
    if (!log || log.projectId !== project || log.source !== "lambda" || log.path !== LIVE_TIMING_PATH ||
        (log.environment !== "production" && log.environment !== "preview") ||
        typeof log.timestamp !== "number" || !Number.isSafeInteger(log.timestamp) || log.timestamp <= 0 ||
        typeof log.id !== "string" || !log.id || log.id.length > 128) continue;
    const fields = timingFields(log.message);
    if (!fields) continue;
    let stream = streams.get(log.environment);
    if (!stream) {
      stream = { stream: { job: "blast-web-timing", environment: log.environment }, values: [] };
      streams.set(log.environment, stream);
    }
    // Loki's timestamps use nanoseconds. Stable sub-ms ordering distinguishes
    // separate logs in the same millisecond without sending Vercel's log ID.
    const nanos = createHash("sha256").update(log.id).digest().readUInt32BE() % 1_000_000;
    const timestamp = BigInt(log.timestamp) * 1_000_000n + BigInt(nanos);
    stream.values.push([String(timestamp), JSON.stringify(fields)]);
  }
  for (const stream of streams.values()) {
    stream.values.sort(([left], [right]) => left.length - right.length || left.localeCompare(right));
  }
  return [...streams.values()];
}
