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
let paused = true;

/** Whether Cetus is paused: true until the adapter upgrade lands. */
export const cetusPaused = (): boolean => paused;

/** Lifts the pause for a test of Cetus's own behaviour, which comes back when the pause ends. Tests only. */
export function liftCetusPauseForTest(lifted: boolean): void {
  paused = !lifted;
}

/** Shown on a draft whose stored Cetus venue moved to Bluefin, so the creator knows where their coin will trade. */
export const CETUS_MOVED_NOTE = "Your pool moved to Bluefin while Cetus takes a short break.";
/** A Cetus venue the creator can still change. */
export const CETUS_PAUSED_CHOOSE = "Cetus is on a short break. Pick Bluefin to launch now.";
/** A Cetus launch already publishing: its venue is fixed, so it waits instead of offering a change it cannot take. */
export const CETUS_PAUSED_PUBLISHING = "Cetus is on a short break. This launch finishes here once it’s back.";

/** The Cetus tiers the page may offer: none while Cetus is paused. */
export function offeredCetusTiers(tiers: CreateCetusTiers | null | undefined): CreateCetusTiers | null {
  return cetusPaused() ? {} : tiers ?? null;
}

/** Launch rules as the page may offer them: no Cetus tier while Cetus is paused. */
export function pausedCetusRules<Rules extends Readonly<{ cetus_tiers: CreateCetusTiers | null }>>(rules: Rules): Rules {
  return { ...rules, cetus_tiers: offeredCetusTiers(rules.cetus_tiers) };
}
