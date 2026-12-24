/** What a coin's check says to a screen reader and in a row's own label; null for a coin without one. */
export function verifiedText({ verified, verifiedCommunity }: Readonly<{ verified?: boolean; verifiedCommunity?: boolean }>): string | null {
  if (verifiedCommunity) return "Verified community";
  return verified ? "Verified" : null;
}
