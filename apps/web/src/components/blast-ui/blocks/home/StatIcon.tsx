import type { StatKey } from "./coin-stats.ts";

/** The 16-unit line glyphs beside each trader stat and the creator line (decorative; the word speaks). */
const PATHS: Readonly<Record<StatKey | "followers" | "launches", string>> = {
  tx: "M2 5h10l-3-3M14 11H4l3 3",
  net: "M2 11l4-4 3 3 5-6",
  top10: "M3 13V8M8 13V3M13 13V6",
  dev: "M10.5 5.5a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0M3 14c.8-3 2.6-4.5 5-4.5s4.2 1.5 5 4.5",
  snipers: "M13 8a5 5 0 1 1-10 0a5 5 0 1 1 10 0M8 1v4M8 11v4M1 8h4M11 8h4",
  insiders: "M6.5 9.5 9.5 6.5M7 4.5l1.3-1.3a2.6 2.6 0 0 1 3.7 3.7L10.7 8.2M9 11.5l-1.3 1.3a2.6 2.6 0 0 1-3.7-3.7L5.3 7.8",
  bundled: "M2.5 5 8 2.5 13.5 5v6L8 13.5 2.5 11zM2.5 5 8 7.5 13.5 5M8 7.5v6",
  liq: "M8 2s4.5 5 4.5 8A4.5 4.5 0 0 1 3.5 10C3.5 7 8 2 8 2z",
  fees: "M14 8A6 6 0 1 1 2 8a6 6 0 1 1 12 0M9.8 5.8C9.4 5.3 8.8 5 8 5c-1.2 0-2 .6-2 1.5S6.8 7.7 8 8s2 .7 2 1.6S9.2 11 8 11c-.9 0-1.6-.3-2-.9M8 4v1M8 11v1",
  pros: "M8 2l1.8 3.7 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4L2.2 6.3l4-.6z",
  followers: "M8.3 6a2.3 2.3 0 1 1-4.6 0a2.3 2.3 0 1 1 4.6 0M1.8 13.5c.6-2.4 2.2-3.6 4.2-3.6s3.6 1.2 4.2 3.6M10.5 4a2.2 2.2 0 0 1 0 4.2M12 10c1.2.4 2 1.6 2.3 3.5",
  launches: "M9.5 2.5c2-1 4-.5 4-.5s.5 2-.5 4L8 11 5 8zM5 8 3 7.5 5.5 5M8 11l.5 2L11 10.5M4.5 11.5 2.5 13.5",
};

export type StatGlyph = keyof typeof PATHS;

export function StatIcon({ kind }: Readonly<{ kind: StatGlyph }>) {
  return (
    <svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" viewBox="0 0 16 16" width="12">
      <path d={PATHS[kind]} />
    </svg>
  );
}
