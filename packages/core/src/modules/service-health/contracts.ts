import { z } from "zod";

export const HEALTH_POLL_MS = 15_000;
export const HEALTH_STALE_MS = 45_000;
/** How long one health answer is shared: by each server process and, for what is left of it, by the CDN. */
export const HEALTH_SHARED_MS = 5_000;

/** Each probe's own round trip, or null where it never answered. An older server sends none. */
const latencySchema = z.object({
  backend: z.number().int().nonnegative().nullable(),
  sui: z.number().int().nonnegative().nullable(),
}).default({ backend: null, sui: null });

export const serviceHealthSchema = z.object({
  checkedAt: z.number().int().nonnegative(),
  backend: z.enum(["healthy", "degraded", "unavailable"]),
  sui: z.object({
    status: z.enum(["healthy", "stale", "unavailable"]),
    checkpoint: z.string().regex(/^\d+$/).nullable(),
    timestampMs: z.number().int().nonnegative().nullable(),
  }),
  latencyMs: latencySchema,
});

export type ServiceHealth = z.infer<typeof serviceHealthSchema>;
