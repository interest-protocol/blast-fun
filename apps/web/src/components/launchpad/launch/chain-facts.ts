// Whether the Coin Registry shared a published currency. The object read from
// the node is the only authority.

import { sharedCurrencyId } from "@blast/core/lib/sui/currency-id.ts";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { normalizeStructTag, normalizeSuiAddress, parseStructTag } from "@mysten/sui/utils";

export type SharedObjectFacts = Readonly<{ objectId: string; initialSharedVersion: string }>;

/** The shared `Currency<Meme>` the Coin Registry creates at its derived address, once registered. */
export async function findCurrencyRegistration(
  client: ClientWithCoreApi,
  memeType: string,
): Promise<SharedObjectFacts | null> {
  const meme = normalizeStructTag(memeType);
  const objectId = sharedCurrencyId(meme);
  const { objects } = await client.core.getObjects({ objectIds: [objectId] });
  const object = objects[0];
  // Only a registry entry that isn't there means unregistered; any other failed read is unknown, not "no".
  if (object instanceof Error && !("reason" in object && object.reason === "notFound")) throw object;
  if (!object || object instanceof Error || object.owner.$kind !== "Shared") return null;
  const tag = parseStructTag(object.type);
  const parameter = tag.typeParams[0];
  const matches =
    tag.address === normalizeSuiAddress("0x2") &&
    tag.module === "coin_registry" &&
    tag.name === "Currency" &&
    parameter !== undefined &&
    normalizeStructTag(parameter) === meme;
  return matches ? { objectId: object.objectId, initialSharedVersion: object.owner.Shared.initialSharedVersion } : null;
}
