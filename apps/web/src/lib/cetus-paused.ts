import type { CreateCetusTiers } from "@blast/core/modules/social/create/cetus-options.ts";

/**
 * Cetus is off for new launches and presales on our web pages (Jose, 2026-12-11).
 * Cetus moved its pool contract to version 16 and now refuses version 15, the
 * version Blast's Cetus adapter package is linked to, so every Cetus launch
 * fails its dry run (`config::checked_package_version`, abort 10). An empty
 * tier list reads as "Cetus offers nothing here": the pages grey Cetus out and
 * move drafts to Bluefin through their existing venue fallback.
 *
 * Delete this once the adapter is upgraded against Cetus v16 and a Cetus
 * launch simulates cleanly on mainnet.
 */
export const CETUS_PAUSED = true;

/** The Cetus tiers the page may offer: none while Cetus is paused. */
export function offeredCetusTiers(tiers: CreateCetusTiers | null | undefined): CreateCetusTiers | null {
  return CETUS_PAUSED ? {} : tiers ?? null;
}
