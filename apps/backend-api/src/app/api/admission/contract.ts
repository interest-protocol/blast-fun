import type { RedisCommands } from "@blast/core/lib/redis.ts";
import type { ClientAddress } from "@blast/core/lib/web-security/client-address.ts";
import type { RateBucket, RatePolicy } from "@blast/core/lib/web-security/rate-limits.ts";
import type { PartnerKeyReader } from "@blast/server/modules/partner-api-keys/contracts.ts";
import type { PartnerRecognition } from "@blast/server/modules/partner-api-keys/recognition.ts";

export type AdmissionDependencies = Readonly<{
  keys: PartnerKeyReader;
  recognition?: PartnerRecognition;
  redis: RedisCommands;
  namespace: string;
  /** Extra trusted sites' namespaces; only first-party read proofs may carry one. */
  extraNamespaces?: readonly string[];
  subjectPepper: string;
  /** Override policies only in isolated local fixtures; runtime uses the registry. */
  policies?: Readonly<Record<RateBucket, RatePolicy>>;
}>;

/** The read owner may reuse only this endpoint's paid quota decision. */
export type Admitted = Readonly<{
  kind: "admitted";
  /** The read to serve; a first-party read is canonicalized to its partner v1 path. */
  request: Request;
  client: ClientAddress;
  endpoint: RateBucket;
  policyVersion: number;
  /** Partner CORS headers every answer carries; empty for first-party reads. */
  headers: Headers;
}>;

/** Admission answered without running a handler: every refusal, and a partner preflight. */
export type Answered = Readonly<{ kind: "answered"; response: Response }>;

/**
 * A partner key passed recognition and the primary granted it, and the request holds its tenant's
 * lane until `release`. The transport registers `release` before `consumeQuota` makes the request's
 * one quota decision; a second call throws.
 */
export type Granted = Readonly<{
  kind: "granted";
  release: () => void;
  consumeQuota(): Promise<Admitted | Answered>;
}>;
