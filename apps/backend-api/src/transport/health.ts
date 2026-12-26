import type { TransportAdmission } from "./admission.ts";
import { requestLifetime } from "./lifetime.ts";
import { unavailableCode } from "./responses.ts";

/** Coalesce probes and retain passing results for 5 s, failures for 1 s. */
export function createHealthProbe(ready: () => Promise<boolean>) {
  let health: Promise<boolean> | undefined;
  let expiresAt = 0;
  return () => {
    const now = Date.now();
    if (!health || now > expiresAt) {
      // Share pending work however long it takes. TTL is measured from probe start.
      expiresAt = Infinity;
      health = Promise.resolve()
        .then(ready)
        .catch(() => false)
        .then((passed) => {
          expiresAt = now + (passed ? 5_000 : 1_000);
          return passed;
        });
    }
    return health;
  };
}

export function createTransportReadiness(
  path: string,
  handler: (request: Request) => Promise<Response>,
  admission: TransportAdmission,
) {
  // A coalesced dependency probe has its own bounded admission lane. Ordinary
  // saturation must not mark a healthy replica unavailable to its load balancer.
  return function readiness(request: Request): Promise<Response> {
    const lifetime = requestLifetime(request, admission.reserveReadiness(), unavailableCode(path));
    return lifetime.run(handler(request));
  };
}
