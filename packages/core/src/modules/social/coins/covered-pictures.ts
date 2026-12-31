import { processSingleton } from "../../../lib/process-singleton.ts";
import type { RoutePath } from "../../backend-api/route-path.ts";
import { storedPictureId } from "./coin-media-url.ts";

/** `GET /api/social/coins/covered`: the pictures the social worker's check found (`pictures/step.ts`), newest first. */
export const COVERED_PICTURES_PATH = "/api/social/coins/covered" satisfies RoutePath;
/** Every page carries the list: 70 kB at the very most. */
export const COVERED_PICTURES_MAX = 2_000;
/** By `storedPictureId`: only pictures Blast stores are checked. */
export type CoveredPicturesResponse = Readonly<{ pictures: readonly string[] }>;

/** The component catalog's sample. */
const SAMPLE = "/examples/nova.svg#covered";
/** Seen by a person on New on 2026-12-30: a topless man on a coin named for it, and a man whose head is on fire. */
const SEEN: ReadonlySet<string> = new Set(["f30097331d60b2724794c82b3b8579b4", "2fe90199c40dce585094a7d2dba15d3a"]);

/** What the check found, as this process or page last heard it: a list the layout read is there for the pictures drawn after it. */
const heard = processSingleton<{ found: ReadonlySet<string> }>("covered-pictures", () => ({ found: new Set() }));

/** Takes over a newly read list. One that is not whole is refused, and the list from before stays: it must never uncover a picture. */
export function coverPictures(answer: unknown): CoveredPicturesResponse {
  const pictures = (answer as Partial<CoveredPicturesResponse> | null)?.pictures;
  if (!Array.isArray(pictures) || pictures.length > COVERED_PICTURES_MAX || !pictures.every((id) => typeof id === "string" && /^[a-f0-9]{32}$/.test(id))) {
    throw new TypeError("The covered pictures have no list.");
  }
  heard.found = new Set(pictures);
  return { pictures };
}

export function pictureCovered(url: string | null | undefined): boolean {
  if (!url) return false;
  const id = storedPictureId(url);
  return id ? SEEN.has(id) || heard.found.has(id) : url === SAMPLE;
}
