"use client";

import type { ReactNode } from "react";

import { timeUntil } from "@blast/core/web/format.ts";

import { useCommitClock } from "#web/components/social/commit/commit-clock.ts";
import { cx } from "./cx";

/**
 * A live countdown (`11d 0h`, `6h 12m`, `1m 16s`). It reads the second clock
 * itself, so only it redraws each second; `now` is the page's time, which the
 * server's markup and the first draw use.
 */
export function TimeLeft({ to, now }: Readonly<{ to: number; now: number }>) {
  const tick = useCommitClock();
  return <>{timeUntil(to, Math.max(tick, now))}</>;
}

/** One fact of a presale card (`.kv`): its symbol, its name and one figure, never a sentence (Jose, 2026-12-24). */
export function Row({ icon, label, children }: Readonly<{ icon?: ReactNode; label: string; children: ReactNode }>) {
  return <div><dt>{icon}{label}</dt><dd className="num">{children}</dd></div>;
}

/** "Following" or "Follows you" next to a name (`.ftag`). */
export function RelTag({ children }: Readonly<{ children: ReactNode }>) {
  return <span className={cx("ftag")}>{children}</span>;
}
