/** Coins sent here are out of everyone's hands: a burn, not a wallet's share. */
export function isBurnAddress(address: string): boolean {
  return /^0x(?:0+|0*dead)$/i.test(address);
}
