import { normalizeSuiAddress } from "@mysten/sui/utils";

import { errorLabel } from "@blast/core/lib/metrics.ts";
import { DCA_ORDER_PACKAGE, LIMIT_ORDER_PACKAGE, SUI_FAST_MCTP_PACKAGE } from "@blast/core/modules/social/trades/fixed-packages.ts";
import { AFTERMATH_DAO_PACKAGE } from "@blast/core/modules/sponsor/aftermath-dao.ts";
import type { WorkerLog } from "#workers/modules/worker-runtime/log.ts";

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

/** After this long without an answer about a package, the team is told that nobody watches it. */
export const PACKAGE_UNANSWERED_AFTER_MS = 60 * 60 * 1_000;

/** One look at every fixed package. `unanswered`: those the node has said nothing about for an hour. */
export type PackageLook = Readonly<{ newer: readonly PackageUpgrade[]; unanswered: readonly FixedPackage[] }>;

/** Null between two looks. A package the node doesn't answer for is logged and asked again next time. */
export type PackageUpgrades = (nowMs: number) => Promise<PackageLook | null>;

export function watchPackageUpgrades(
  { versions, log, packages = FIXED_PACKAGES }: Readonly<{ versions: PackageVersions; log: WorkerLog; packages?: readonly FixedPackage[] }>,
): PackageUpgrades {
  let askedMs = Number.NEGATIVE_INFINITY;
  const silentSinceMs = new Map<string, number>();

  async function newestOf(listed: string) {
    const last = (await versions(listed)).at(-1);
    if (!last?.packageId) throw new Error("The node named no version.");
    return { address: normalizeSuiAddress(last.packageId), version: String(last.version ?? "") };
  }

  return async (nowMs) => {
    if (nowMs - askedMs < PACKAGE_UPGRADES_EVERY_MS) return null;
    askedMs = nowMs;
    const newer = await Promise.all(packages.map(async ({ name, package: listed }): Promise<PackageUpgrade[]> => {
      try {
        const { address, version } = await newestOf(listed);
        silentSinceMs.delete(listed);
        return address === listed ? [] : [{ name, listed, newest: address, version }];
      } catch (error) {
        if (!silentSinceMs.has(listed)) silentSinceMs.set(listed, nowMs);
        log("social.worker.package_unanswered", { name, package: listed, error: errorLabel(error) });
        return [];
      }
    }));
    return {
      newer: newer.flat(),
      unanswered: packages.filter((fixed) => nowMs - (silentSinceMs.get(fixed.package) ?? nowMs) >= PACKAGE_UNANSWERED_AFTER_MS),
    };
  };
}
