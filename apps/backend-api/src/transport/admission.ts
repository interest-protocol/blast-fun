import { integerInRange } from "@blast/core/lib/config/bounded-integer.ts";
import { observeAdmission, observeTransportBusy } from "./metrics.ts";
import { createPrivateAdmission } from "./private-admission.ts";

import type { BackendHttpOptions } from "./contracts.ts";
import type { RequestTarget } from "./request.ts";
import { refusal } from "./responses.ts";

export function createTransportAdmission(options: BackendHttpOptions) {
  if (
    options.maxPrivateWorkMs !== undefined &&
    !integerInRange(options.maxPrivateWorkMs, 1, 280_000)
  ) {
    throw new Error("Invalid transport private work cap.");
  }
  const maxInflight = options.maxInflight ?? 64;
  const maxAdminInflight = options.maxAdminInflight ?? Math.min(4, maxInflight);
  if (
    !integerInRange(maxInflight, 1, 256) ||
    !integerInRange(maxAdminInflight, 1, Math.min(16, maxInflight))
  ) {
    throw new Error("Invalid transport admission limits.");
  }
  const partnerReserved = options.partnerReservedInflight ?? 0;
  if (
    !Number.isInteger(partnerReserved) ||
    partnerReserved < 0 ||
    (partnerReserved > 0 && partnerReserved >= maxInflight - maxAdminInflight)
  ) {
    throw new Error("Partner reservations must leave anonymous/private and admin capacity.");
  }
  let inflight = 0;
  let otherInflight = 0;
  const inflightByKind = { read: 0, private: 0, analytics: 0, operator: 0, cron: 0 };
  const limits = {
    read: Infinity,
    private: Infinity,
    analytics: Infinity,
    operator: maxAdminInflight,
    cron: 2,
  } satisfies Record<RequestTarget["kind"], number>;
  // A read that may take seconds gets a quarter of the places, so slow ones never keep the others out.
  const maxLongReads = Math.max(1, Math.floor((maxInflight - partnerReserved) / 4));
  let longReads = 0;
  let healthInflight = 0;
  const reservePrivateLane = createPrivateAdmission(maxInflight - partnerReserved);
  let drain: PromiseWithResolvers<void> | undefined;

  return {
    reservePartner() {
      if (drain) {
        throw refusal(503, "busy");
      }
      inflight++;
      return releaseInflight;
    },
    reserveReadiness() {
      if (drain || healthInflight >= 8) {
        observeTransportBusy("readiness", !!drain);
        throw refusal(503, "busy");
      }
      healthInflight++;
      inflight++;
      observeAdmission("readiness", "admitted");
      return () => {
        healthInflight--;
        releaseInflight();
      };
    },
    reserveOrdinary(target: RequestTarget, pendingRequests: number) {
      const longRead = target.kind === "read" && target.budget !== undefined;
      if (
        drain ||
        otherInflight >= maxInflight - partnerReserved ||
        (!options.preparePartner && pendingRequests > maxInflight) ||
        inflightByKind[target.kind] >= limits[target.kind] ||
        (longRead && longReads >= maxLongReads)
      ) {
        observeTransportBusy("ordinary", !!drain);
        throw refusal(503, "busy");
      }
      inflight++;
      otherInflight++;
      inflightByKind[target.kind]++;
      if (longRead) {
        longReads++;
      }
      observeAdmission("ordinary", "admitted");
      return () => {
        otherInflight--;
        inflightByKind[target.kind]--;
        if (longRead) {
          longReads--;
        }
        releaseInflight();
      };
    },
    reservePrivate: reservePrivateLane,
    isDraining() {
      return !!drain;
    },
    drain(): Promise<void> {
      drain ??= Promise.withResolvers<void>();
      if (inflight === 0) {
        drain.resolve();
      }
      return drain.promise;
    },
  };

  function releaseInflight() {
    inflight--;
    if (inflight === 0) {
      drain?.resolve();
    }
  }
}

export type TransportAdmission = ReturnType<typeof createTransportAdmission>;
