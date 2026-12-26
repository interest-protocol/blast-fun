import { setTimeout as pause } from "node:timers/promises";

import type { ClientWithCoreApi } from "@mysten/sui/client";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { withNamedSuiErrors } from "@blast/core/lib/sui/errors.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { REBUILD_PAUSES_MS } from "./after-step.ts";

export type OwnedRef = Readonly<{ object_id: string; version: string; digest: string }>;
/** Objects as the node holds them now, in the order asked; null for one that is gone or not owned by an address. */
export type OwnedObjectRefs = (objectIds: readonly string[], signal: AbortSignal) => Promise<readonly (OwnedRef & Readonly<{ owner: string }> | null)[]>;

export async function readOwnedObjectRefs(client: ClientWithCoreApi, objectIds: readonly string[], signal: AbortSignal): ReturnType<OwnedObjectRefs> {
  const { objects } = await withNamedSuiErrors(client.core.getObjects({ objectIds: [...objectIds], signal }));
  return objects.map((object) => object instanceof Error || object.owner.$kind !== "AddressOwner" ? null
    : { object_id: object.objectId, version: object.version, digest: object.digest, owner: object.owner.AddressOwner });
}

/**
 * The live references a creation is built on, each owned by `owner`. A creation that ran and failed on
 * Sui still moved what it took to a new version, so the publish-time references never build again.
 *
 * One held elsewhere is refused (`not_owned`): there is nothing left to build. One the node does not
 * show is read again first, for as long as a build waits: right after the publish it can be a machine
 * behind the node's address that has not got it yet.
 */
export async function liveOwnedRefs(read: OwnedObjectRefs, objectIds: readonly string[], owner: string, signal: AbortSignal): Promise<readonly OwnedRef[]> {
  const readNow = () => read(objectIds, signal).catch(() => {
    throw new SocialRouteError("service_unavailable");
  });
  let refs = await readNow();
  for (const pauseMs of REBUILD_PAUSES_MS) {
    if (objectIds.every((_, index) => refs[index])) break;
    await pause(pauseMs, undefined, { signal });
    refs = await readNow();
  }
  return objectIds.map((objectId, index) => {
    const ref = refs[index];
    if (!ref || normalizeSuiAddress(ref.object_id) !== normalizeSuiAddress(objectId) || normalizeSuiAddress(ref.owner) !== normalizeSuiAddress(owner)) {
      throw new SocialRouteError("invalid_request", { extra: { field: "coin", reason: "not_owned" } });
    }
    return { object_id: objectId, version: ref.version, digest: ref.digest };
  });
}
