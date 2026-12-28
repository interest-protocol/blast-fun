import { normalizeSuiAddress } from "@mysten/sui/utils";

import { DCA_ORDER_PACKAGE, LIMIT_ORDER_PACKAGE, SUI_FAST_MCTP_PACKAGE } from "@blast/core/modules/social/trades/fixed-packages.ts";
import { AFTERMATH_DAO_PACKAGE } from "@blast/core/modules/sponsor/aftermath-dao.ts";

export type FixedPackage = Readonly<{ name: string; package: string }>;

/**
 * Every package of another team that Blast calls at a fixed address. An
 * upgrade is published at a new address, and its team can then close the old
 * one. Cetus's router and adapters are not here: Cetus names those itself
 * (`trade-packages.ts`).
 */
export const FIXED_PACKAGES: readonly FixedPackage[] = Object.freeze([
  { name: "Aftermath DAO-fee pools", package: AFTERMATH_DAO_PACKAGE },
  { name: "Aftermath limit orders", package: LIMIT_ORDER_PACKAGE },
  { name: "Aftermath DCA orders", package: DCA_ORDER_PACKAGE },
  { name: "Mayan bridge", package: SUI_FAST_MCTP_PACKAGE },
]);

/** One small request to the node per fixed package each time, from the one worker that holds the lease. */
export const PACKAGE_UPGRADES_EVERY_MS = 5 * 60 * 1_000;

/** The versions of a package, oldest first, asked with the address of any of them. */
export type PackageVersions = (packageId: string) => Promise<readonly Readonly<{ packageId?: string; version?: bigint }>[]>;

export type PackageUpgrade = Readonly<{ name: string; listed: string; newest: string; version: string }>;

/** The fixed packages that have a newer version than the one Blast calls; empty between two looks. A package the node doesn't answer for is asked again next time. */
export type PackageUpgrades = (nowMs: number) => Promise<readonly PackageUpgrade[]>;

export function watchPackageUpgrades(
  { versions, packages = FIXED_PACKAGES }: Readonly<{ versions: PackageVersions; packages?: readonly FixedPackage[] }>,
): PackageUpgrades {
  let askedMs = Number.NEGATIVE_INFINITY;
  return async (nowMs) => {
    if (nowMs - askedMs < PACKAGE_UPGRADES_EVERY_MS) return [];
    askedMs = nowMs;
    const answers = await Promise.allSettled(packages.map(async ({ name, package: listed }): Promise<PackageUpgrade[]> => {
      const last = (await versions(listed)).at(-1);
      if (!last?.packageId || normalizeSuiAddress(last.packageId) === listed) return [];
      return [{ name, listed, newest: normalizeSuiAddress(last.packageId), version: String(last.version ?? "") }];
    }));
    return answers.flatMap((answer) => answer.status === "fulfilled" ? answer.value : []);
  };
}
