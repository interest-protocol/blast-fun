import { z } from "zod";

export const HEALTH_POLL_MS = 15_000;
export const HEALTH_STALE_MS = 45_000;
/** How long one health answer is shared: by each server process and, for what is left of it, by the CDN. */
export const HEALTH_SHARED_MS = 5_000;

export const serviceHealthSchema = z.object({
  checkedAt: z.number().int().nonnegative(),
  backend: z.enum(["healthy", "degraded", "unavailable"]),
  sui: z.object({
    status: z.enum(["healthy", "stale", "unavailable"]),
    checkpoint: z.string().regex(/^\d+$/).nullable(),
    timestampMs: z.number().int().nonnegative().nullable(),
  }),
});

export type ServiceHealth = z.infer<typeof serviceHealthSchema>;

/** A socket sample can replace the HTTP schedule only while this fresh. */
export const HEALTH_SOCKET_MAX_AGE_MS = HEALTH_POLL_MS;
export const HEALTH_SOCKET_MAX_BYTES = 512;
const HEALTH_SOCKET_MAX_CLOCK_SKEW_MS = 5_000;

export function healthSocketRemainingMs(checkedAt: number, now: number): number {
  const age = now - checkedAt;
  if (age < -HEALTH_SOCKET_MAX_CLOCK_SKEW_MS) return 0;
  return Math.max(0, HEALTH_SOCKET_MAX_AGE_MS - Math.max(0, age));
}
