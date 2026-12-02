/** The ring's heat step: 1 under 25 %, 2 under 70 %, 3 (glows and shifts) under 90 %, 4 (gold) from 90 %. */
export function bondingTier(percent: number): 1 | 2 | 3 | 4 {
  if (percent < 25) return 1;
  if (percent < 70) return 2;
  if (percent < 90) return 3;
  return 4;
}

/** The fill's pink, deeper as the curve fills: hue 332, saturation 0 → 100 %, lightness 62 → 56 % by 90 %. */
export function ringColor(percent: number): string {
  const k = Math.min(Math.max(percent, 0) / 90, 1);
  return `hsl(332 ${Math.round(k * 100)}% ${Math.round((62 - k * 6) * 10) / 10}%)`;
}
