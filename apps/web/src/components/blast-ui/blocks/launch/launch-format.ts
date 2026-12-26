/** A whole-coin figure, short: `10.2K`, `1.25M`, `840`, and to 4 places under 1 (`0.0228` hashiBTC). */
export function compact(value: number): string {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: compactPlaces(value) }).format(value);
}

function compactPlaces(value: number): number {
  if (value >= 1_000) return 1;
  return value >= 1 ? 2 : 4;
}
