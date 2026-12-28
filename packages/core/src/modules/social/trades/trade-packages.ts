import { isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";

import listed from "./trade-packages.json" with { type: "json" };

/**
 * The Move packages a routed swap may call. Cetus's answer names them: the
 * router in `packages.aggregator_v3` and one adapter per leg in
 * `published_at`. A route is used only when each is listed here. Code never
 * changes at an address: an upgrade is published at a new one, so it is read
 * first and then added, to `trade-packages.json` or at once with `SOCIAL_TRADE_PACKAGES`.
 */
export type TradePackages = Readonly<Record<string, readonly string[]>>;

const ROUTER = "ROUTER";

/** As Cetus's answers named them on 2026-12-27; an adapter's earlier version stays while it works. */
export const TRADE_PACKAGES: TradePackages = Object.freeze(listed);

/** The packages of a route that are not listed, each as `<ROUTER or provider>:<package>`, comma separated; null when all are. */
export function unlistedPackage(
  route: Readonly<{ aggregatorPackage: string; paths: readonly Readonly<{ provider: string; publishedAt: string }>[] }>,
  packages: TradePackages,
): string | null {
  const named = [[ROUTER, route.aggregatorPackage] as const, ...route.paths.map((path) => [path.provider, path.publishedAt] as const)];
  const unlisted = named.filter(([owner, address]) => !packages[owner]?.includes(address)).map((entry) => entry.join(":"));
  return unlisted.length > 0 ? [...new Set(unlisted)].join(",") : null;
}

/**
 * `SOCIAL_TRADE_PACKAGES`: packages to accept besides `TRADE_PACKAGES`, comma
 * separated, each `ROUTER:<package>` or `<PROVIDER>:<package>`. It lets an
 * upgrade that was read go live without a release. Anything else throws.
 */
export function parseTradePackages(value: string | undefined): TradePackages {
  const entries = (value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  const packages: Record<string, readonly string[]> = { ...TRADE_PACKAGES };
  for (const entry of entries) {
    const [name = "", address = "", ...rest] = entry.split(":");
    const owner = name.toUpperCase();
    if (rest.length > 0 || !/^[A-Z0-9]{1,32}$/.test(owner) || !isValidSuiAddress(address)) {
      throw new Error("SOCIAL_TRADE_PACKAGES: each entry is ROUTER:<package> or <PROVIDER>:<package>");
    }
    packages[owner] = [...(packages[owner] ?? []), normalizeSuiAddress(address)];
  }
  return Object.freeze(packages);
}
