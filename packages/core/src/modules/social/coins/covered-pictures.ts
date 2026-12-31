import { processSingleton } from "../../../lib/process-singleton.ts";
import type { RoutePath } from "../../backend-api/route-path.ts";
import { storedPictureId } from "./coin-media-url.ts";

/** `GET /api/social/coins/covered`: the pictures the social worker's check found (`pictures/step.ts`), in no order. */
export const COVERED_PICTURES_PATH = "/api/social/coins/covered" satisfies RoutePath;
/**
 * All of them, as every page carries the list and one left out would show again. By the first 12 characters of
 * `storedPictureId`, one after the other: 12 bytes each, and one chance in 28,000 that 10,000 of them ever blur one of a
 * million other pictures.
 */
export type CoveredPicturesResponse = Readonly<{ pictures: string }>;
const NAMED_BY = 12;
const shortId = (id: string) => id.slice(0, NAMED_BY);
export const coveredList = (ids: readonly string[]): CoveredPicturesResponse => ({ pictures: ids.map(shortId).join("") });

/** The component catalog's sample. */
const SAMPLE = "/examples/nova.svg#covered";
/** Seen by a person on New on 2026-12-30: a topless man on a coin named for it, and a man whose head is on fire. */
const SEEN: ReadonlySet<string> = new Set(["f30097331d60b2724794c82b3b8579b4", "2fe90199c40dce585094a7d2dba15d3a"]);

/** What the check found, as this process or page last heard it: a list the layout read is there for the pictures drawn after it. */
const heard = processSingleton<{ found: ReadonlySet<string> }>("covered-pictures", () => ({ found: new Set() }));

/** Takes over a newly read list. One that is not whole is refused, and the list from before stays: it must never uncover a picture. */
export function coverPictures(answer: unknown): CoveredPicturesResponse {
  const pictures = (answer as Partial<CoveredPicturesResponse> | null)?.pictures;
  if (typeof pictures !== "string" || pictures.length % NAMED_BY || !/^[a-f0-9]*$/.test(pictures)) {
    throw new TypeError("The covered pictures have no list.");
  }
  heard.found = new Set(pictures.match(/.{12}/g));
  return { pictures };
}

export function pictureCovered(url: string | null | undefined): boolean {
  if (!url) return false;
  const id = storedPictureId(url);
  return id ? SEEN.has(id) || heard.found.has(shortId(id)) : url === SAMPLE;
}
