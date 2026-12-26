import { deriveObjectID, normalizeStructTag, SUI_COIN_REGISTRY_OBJECT_ID } from "@mysten/sui/utils";

/** The address of `coinType`'s shared `Currency` in the Coin Registry (`0xc`), registered or not. */
export function sharedCurrencyId(coinType: string): string {
  return deriveObjectID(SUI_COIN_REGISTRY_OBJECT_ID, `0x2::coin_registry::CurrencyKey<${normalizeStructTag(coinType)}>`, new Uint8Array([0]));
}
