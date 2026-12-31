import { processSingleton } from "../../../lib/process-singleton.ts";
import type { RoutePath } from "../../backend-api/route-path.ts";

/** `GET /api/social/coins/covered`: the pictures the social worker's check found (`pictures/step.ts`). */
export const COVERED_PICTURES_PATH = "/api/social/coins/covered" satisfies RoutePath;
export type CoveredPicturesResponse = Readonly<{ pictures: readonly string[] }>;

/** Coin pictures the site blurs until someone asks to see them: seen by a person, and named by their address. */
const NAMED: ReadonlySet<string> = new Set([
  // The component catalog's sample.
  "/examples/nova.svg#covered",
  // Seen on New on 2026-12-30: a topless man on a coin named for it, and a man whose head is on fire.
  "https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/f30097331d60b2724794c82b3b8579b4b44c55fb0c492b0724154fb54b8c41a5.webp",
  "https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/72844328-d7a1-4d01-af2b-1a6ea8aed009/2fe90199c40dce585094a7d2dba15d3a65498a66d546945cab550afe1d038b77.webp",
]);

/** What the check found, as this process or page last heard it: a list the layout read is there for the pictures drawn after it. */
const heard = processSingleton<{ found: ReadonlySet<string> }>("covered-pictures", () => ({ found: new Set() }));

/** Takes over a newly read list. */
export function coverPictures({ pictures }: CoveredPicturesResponse): void {
  heard.found = new Set(pictures);
}

export function pictureCovered(url: string | null | undefined): boolean {
  return Boolean(url) && (NAMED.has(url!) || heard.found.has(url!));
}
