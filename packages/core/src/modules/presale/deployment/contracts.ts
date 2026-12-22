import type { BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import type { PresaleDeployment } from "@interest-protocol/blast-sdk/presale";

/** Blast runs on mainnet only; every other network is refused, tests included. */
export type PresaleNetwork = "mainnet";

export type PresaleSharedObject = Readonly<{
  objectId: string;
  /** A positive u64 decimal string. */
  initialSharedVersion: string;
}>;

/** The presale identities derived from the selected Blast deployment or a local fixture. */
export type PresaleRuntimeIdentity = Readonly<{
  schemaVersion: 2;
  manifest?: BlastDeployment;
  network: PresaleNetwork;
  /** The genesis checkpoint digest the node's Core API reports. */
  chainIdentifier: string;
  /** The published presale source commit (40 lowercase hex). */
  contractsCommit: string;
  /** The SDK source commit the backend runs (40 lowercase hex). */
  sdkCommit: string;
  presale: PresaleDeployment;
  /** Local rehearsal checkpoint. Published deployments carry their own evidence. */
  publishCheckpoint?: string;
  venues: Readonly<{
    cetus?: Readonly<{
      globalConfig: PresaleSharedObject;
      pools: PresaleSharedObject;
      burnManager: PresaleSharedObject;
    }>;
    bluefin?: Readonly<{ globalConfig: PresaleSharedObject }>;
    /** Published only as part of the complete Aftermath DAO venue identity. */
    aftermath?: Readonly<{
      vendorPackageId: string;
      poolRegistry: PresaleSharedObject;
      daoFeeVersion: PresaleSharedObject;
    }>;
  }>;
}>;

/**
 * Why no identity is in force, as a fixed label that is safe to log:
 * - `missing`: `PRESALE_DEPLOYMENT_MANIFEST` is unset or blank;
 * - `malformed`: not JSON, or not exactly the schema above;
 * - `network_mismatch`: the chain identifier is not mainnet's genesis;
 * - `network_not_allowed`: the identity names a network other than mainnet;
 * - `fixture_identity`: production names a test or placeholder ID.
 */
export type PresaleIdentityProblem =
  | "missing"
  | "malformed"
  | "deployment_mismatch"
  | "network_mismatch"
  | "network_not_allowed"
  | "fixture_identity";

export type PresaleDeploymentState =
  | Readonly<{ status: "ready"; identity: PresaleRuntimeIdentity }>
  | Readonly<{ status: "unavailable"; reason: PresaleIdentityProblem }>;

/** The part of a Sui Core API client the identity check reads. */
export type ChainIdentifierNode = Readonly<{
  core: Readonly<{
    getChainIdentifier(options?: { signal?: AbortSignal }): Promise<{ chainIdentifier: string }>;
  }>;
}>;
