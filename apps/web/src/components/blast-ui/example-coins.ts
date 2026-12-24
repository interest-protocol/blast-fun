/**
 * The one set of made-up coins and wallets, for the catalog's examples and the tests only: product code may
 * not import it. No coin or wallet here exists, so nothing we show or test depends on a real one.
 */

/** Coins nobody launched, with short addresses no real package has. */
export const NOVA_COIN = "0xc01::nova::NOVA";
/** What another coin is priced in, where an example needs a pay coin besides SUI. */
export const PIP_COIN = "0xc03::pip::PIP";
export const FROGGY_COIN = "0xc04::froggy::FROGGY";

/**
 * A wallet nobody holds, as long as a real one, for blocks that shorten the address: `sampleWallet(0x7a3f)`
 * reads 0x7a3f…7a3f on screen. It takes a small number, so no real address fits through it.
 */
export function sampleWallet(id: number): string {
  if (!Number.isInteger(id) || id < 1 || id > 0xffff) throw new RangeError("A sample wallet is a number from 1 to 0xffff.");
  const mark = id.toString(16).padStart(4, "0");
  return `0x${mark}${"0".repeat(56)}${mark}`;
}

/** A made-up coin at a real one's length, for the blocks whose job is to shorten, wrap or encode the address. */
export function sampleCoin(id: number, ticker: string): string {
  return `${sampleWallet(id)}::${ticker.toLowerCase()}::${ticker}`;
}
