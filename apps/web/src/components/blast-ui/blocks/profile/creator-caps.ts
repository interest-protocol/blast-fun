import { profilePath } from "../../nav.ts";

export type CapCoin = Readonly<{ launchId: string; symbol: string | null; iconUrl: string | null; coin: string }>;

export function creatorCapsHref(callsign: string) {
  return profilePath(callsign) + "#claims";
}

export function creatorCapsNotice(coins: readonly CapCoin[], setup = false) {
  if (setup) return "Set up your wallet to claim your creator rights";
  const symbol = coins[0]?.symbol;
  return coins.length === 1 && symbol ? `${symbol} creator rights ready` : "Creator rights ready";
}
