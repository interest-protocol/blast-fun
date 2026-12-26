import { normalizeStructTag } from "@mysten/sui/utils";

export function coinArtworkIdentity(coinType: string | undefined, fallbackId: string, network = "mainnet") {
  try { return `sui:${network}:${normalizeStructTag(coinType ?? fallbackId)}`; }
  catch { return `sui:${network}:presale:${fallbackId}`; }
}

/** The one hue of a coin without a logo, from its address: every screen and size draws that coin in it. */
export function coinHue(coinType: string | undefined, fallbackId = "", network?: string): number {
  const identity = coinArtworkIdentity(coinType, fallbackId, network);
  let hash = 17;
  for (let i = 0; i < identity.length; i++) hash = Math.imul(hash ^ identity.charCodeAt(i), 2654435761) >>> 0;
  return hash % 360;
}

/** The letter on that picture: the ticker's first, in capitals. */
export function coinInitial(symbol: string): string {
  return Array.from(symbol.trim().replace(/^\$/, "").toUpperCase())[0] ?? "";
}
