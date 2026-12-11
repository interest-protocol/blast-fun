import { HEALTH_STALE_MS, type ServiceHealth } from "@blast/core/modules/service-health/contracts.ts";

type HealthDependencies = Readonly<{
  backend: () => Promise<ServiceHealth["backend"]>;
  sui: () => Promise<{ checkpoint: string; timestampMs: number }>;
  now?: () => number;
  /** Monotonic reading for the probe trips: wall-clock time can step while one is in flight. */
  sinceStart?: () => number;
}>;

/** One probe's answer and what its round trip took. */
async function probe<T>(run: () => Promise<T>, sinceStart: () => number): Promise<{ answer: T; latencyMs: number }> {
  const started = sinceStart();
  const answer = await run();
  return { answer, latencyMs: Math.max(0, Math.round(sinceStart() - started)) };
}

/** Independent probes: a responding indexer does not establish Sui availability. */
export async function readServiceHealth(dependencies: HealthDependencies): Promise<ServiceHealth> {
  const sinceStart = dependencies.sinceStart ?? (() => performance.now());
  const [backend, sui] = await Promise.allSettled([
    probe(() => Promise.resolve().then(dependencies.backend), sinceStart),
    probe(() => Promise.resolve().then(dependencies.sui), sinceStart),
  ]);
  const checkedAt = (dependencies.now ?? Date.now)();
  const checkpoint = sui.status === "fulfilled" ? sui.value.answer : null;
  const valid = checkpoint !== null && /^\d+$/.test(checkpoint.checkpoint)
    && Number.isSafeInteger(checkpoint.timestampMs) && checkpoint.timestampMs > 0
    && checkpoint.timestampMs <= checkedAt + 5_000;

  return {
    checkedAt,
    backend: backend.status === "fulfilled" ? backend.value.answer : "unavailable",
    sui: valid ? {
      ...checkpoint,
      status: checkedAt - checkpoint.timestampMs <= HEALTH_STALE_MS ? "healthy" : "stale",
    } : { status: "unavailable", checkpoint: null, timestampMs: null },
    latencyMs: {
      backend: backend.status === "fulfilled" ? backend.value.latencyMs : null,
      sui: sui.status === "fulfilled" ? sui.value.latencyMs : null,
    },
  };
}
