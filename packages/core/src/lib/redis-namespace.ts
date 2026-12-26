import { createHash } from "node:crypto";
import { z } from "zod";

import type { DeploymentIdentity } from "./config/deployment-identity.ts";

// The web relay signs the same namespace as the backend without loading the Redis client.
/** Explicit environment identity prevents preview counters/data from sharing production keys. */
export function redisNamespace(value: string | undefined): string {
  if (!z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/).safeParse(value).success) {
    throw new Error(
      "BLAST_REDIS_NAMESPACE must identify the network, deployment and environment.",
    );
  }
  return value as string;
}

/** Keep existing counters stable while isolating preview branches from production. */
export function quotaNamespace(
  base: string | undefined,
  identity: Pick<DeploymentIdentity, "target" | "branch">,
): string {
  return createHash("sha256")
    .update(JSON.stringify([redisNamespace(base), identity.target, identity.branch]))
    .digest("hex");
}
