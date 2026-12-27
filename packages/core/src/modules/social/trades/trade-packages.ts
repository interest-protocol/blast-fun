import { isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";

/**
 * The Move packages a routed swap may call. Cetus's answer names them: the
 * router in `packages.aggregator_v3` and one adapter per leg in
 * `published_at`. A route is used only when each is listed here. Code never
 * changes at an address: an upgrade is published at a new one, so it is read
 * first and then added, here or at once with `SOCIAL_TRADE_PACKAGES`.
 */
export type TradePackages = Readonly<Record<string, readonly string[]>>;

const ROUTER = "ROUTER";

/** As Cetus's answers named them on 2026-12-27; an adapter's earlier version stays while it works. */
export const TRADE_PACKAGES: TradePackages = Object.freeze({
  [ROUTER]: ["0xffd4058af7d6f6d66c335930cced8c91e38ec943e2392232aee27e8127e684e9"],
  CETUS: [
    "0x256bdef56e37720bd8521ffcb484d1e5605909abb1eec7ba09b822f059b735d1",
    "0x87b17d7f0b448b83ab934a13eb64b05b60e17d0a371e2a721c241bcf3f5ec9e7",
  ],
  BLUEFIN: ["0x4e7c4ba436f8fd5b3c6bb514880ccd11c5109c83c45b5e037394b94204dbbb80"],
  CETUSDLMM: ["0xb2cd3c25818346bcbf2ecab545ddcb576b0cd69fe35adf4efd3628645ac6d8f7"],
  MOMENTUM: ["0x9ee634c7e78b7b5132ba6ab56f30b51f4feb2b517eb685e5bf5ea1dc959f2fe1"],
  MAGMA: ["0x5c01c240154fecc6d01ab379015c370b129bceac38f9cfce3c666fb6b9cfb181"],
  FERRADLMM: ["0x3aeee81b8b88da7e9b4b22ceca217fc198dac1e5be61e417a8cb7733acb1b8a8"],
});

/** The first package of a route that is not listed, as `<ROUTER or provider>:<package>`; null when all are. */
export function unlistedPackage(
  route: Readonly<{ aggregatorPackage: string; paths: readonly Readonly<{ provider: string; publishedAt: string }>[] }>,
  packages: TradePackages,
): string | null {
  const named = [[ROUTER, route.aggregatorPackage] as const, ...route.paths.map((path) => [path.provider, path.publishedAt] as const)];
  const unlisted = named.find(([owner, address]) => !packages[owner]?.includes(address));
  return unlisted ? unlisted.join(":") : null;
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
