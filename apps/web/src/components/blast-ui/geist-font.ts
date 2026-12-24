import { Geist } from "next/font/google";

/**
 * Geist, the body face, on its own so the root layout can set `--font-geist` on `<html>` (for UI
 * a portal mounts outside the Blast UI root) without preloading the mono and display faces on
 * every route. `fonts.ts` re-exports it with the others; see there for why the axis ships whole.
 */
export const geist = Geist({
  subsets: ["latin"],
  weight: "variable",
  display: "swap",
  variable: "--font-geist",
});
