"use client";

import type { BarStage } from "@blast/core/modules/presale/presentation.ts";

import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";

import { dyn } from "./csp-style.ts";

export function ProgressBar({
  pct,
  small,
  className,
  stage,
  label,
  smooth,
}: Readonly<{ pct: number; small?: boolean; className?: string; stage?: BarStage | null; label?: string; smooth?: boolean }>) {
  const value = Math.max(0, Math.min(100, pct));
  // The width is set after hydration, through the CSSOM: the site's CSP blocks (and logs) a server-written style attribute.
  const fill = dyn(smooth ? { transform: `scaleX(${value / 100})` } : { width: `${value}%` });
  const hydrated = useHydrated();
  return (
    <span aria-label={label} aria-valuemax={label ? 100 : undefined} aria-valuemin={label ? 0 : undefined} aria-valuenow={label ? value : undefined} className={className} data-progress-bar={small ? "small" : ""} data-progress-smooth={smooth || undefined} data-stage={stage ?? undefined} role={label ? "progressbar" : undefined}>
      <i data-csp-style={fill["data-csp-style"]} style={hydrated ? fill.style : undefined} />
    </span>
  );
}
