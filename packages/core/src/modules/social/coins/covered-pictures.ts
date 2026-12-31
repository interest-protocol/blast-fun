import { processSingleton } from "../../../lib/process-singleton.ts";
import type { RoutePath } from "../../backend-api/route-path.ts";
import { storedPictureId } from "./coin-media-url.ts";

/** `GET /api/social/coins/covered`: the pictures the social worker's check found (`pictures/step.ts`), in no order. */
export const COVERED_PICTURES_PATH = "/api/social/coins/covered" satisfies RoutePath;
/**
 * All of them, as every page carries the list and one left out would show again: the first `by` characters of each
 * `storedPictureId`, one after the other. The answer never outgrows `LIST_MAX`. Up to 10,000 pictures each has 12
 * characters, and there is one chance in 28,000 that one of a million other pictures ever starts blurred. With more,
 * each gets fewer: 20,000 blur one other picture in 840, 30,000 one in three, and over 120,000 every one. So a list that
 * is too long covers too much, and never shows a picture that is on it.
 */
export type CoveredPicturesResponse = Readonly<{ by: number; pictures: string; /** When the database was read, by its clock. */ at: number }>;
const LIST_MAX = 120_000;
const NAMED_BY = 12;
/** From this many on, others start blurred too: time to bring the list to the page another way. */
export const COVERED_PICTURES_FULL = LIST_MAX / NAMED_BY;
export function coveredList(ids: readonly string[], at: number): CoveredPicturesResponse {
  const by = Math.max(1, Math.min(NAMED_BY, Math.floor(LIST_MAX / ids.length)));
  return { by, pictures: [...new Set(ids.map((id) => id.slice(0, by)))].join(""), at };
}

/** The component catalog's sample. */
const SAMPLE = "/examples/nova.svg#covered";

/**
 * How long a list stands after the database was read, however many caches and pages it went through since. It is read
 * again every minute, so one this old is from before an outage, and may miss what was found since.
 */
export const COVERED_LIST_STANDS_MS = 10 * 60_000;

/**
 * What the check found, as this process or page last heard it: a list the layout read is there for the pictures drawn
 * after it. Null until the first one. Every picture Blast stores is covered until then, and once a list no longer stands.
 */
const heard = processSingleton<{ list: CoveredPicturesResponse | null; found: ReadonlySet<string>; atMs: number }>("covered-pictures", () => ({ list: null, found: new Set(), atMs: 0 }));
/** The list in force, null when there is none that stands. */
export const coveredListNow = (): CoveredPicturesResponse | null => Date.now() - heard.atMs < COVERED_LIST_STANDS_MS ? heard.list : null;

/**
 * Takes over a newly read list. One that is not whole is refused, and the list from before stays: it must never uncover
 * a picture. One read before that list was changes nothing, as answers can overtake each other and caches keep older
 * ones. Nor does one of the same moment: it is the same list again, whose ten minutes are running, or one of two that
 * nobody can tell the order of, and the next read settles that.
 */
export function coverPictures(answer: unknown): void {
  const { by = 0, pictures, at = 0 } = (answer ?? {}) as Partial<CoveredPicturesResponse>;
  if (!Number.isInteger(by) || by < 1 || by > NAMED_BY || !Number.isSafeInteger(at) || at < 1 || typeof pictures !== "string" || pictures.length % by || !/^[a-f0-9]*$/.test(pictures)) {
    throw new TypeError("The covered pictures have no list.");
  }
  if (heard.list && at <= heard.list.at) return;
  heard.list = { by, pictures, at };
  heard.found = new Set(pictures.match(new RegExp(`.{${by}}`, "g")));
  // A device whose clock is behind still lets a list go ten minutes after it came.
  heard.atMs = Math.min(at, Date.now());
}

/** Whether the picture with this `storedPictureId` is covered. */
export function storedPictureCovered(id: string): boolean {
  const list = coveredListNow();
  return !list || heard.found.has(id.slice(0, list.by));
}

/** Whether the picture can ever be covered, so an image with it on must not stay in a cache Blast can't empty. */
export const pictureCanBeCovered = (url: string | null | undefined): boolean => Boolean(url && storedPictureId(url));

export function pictureCovered(url: string | null | undefined): boolean {
  if (!url) return false;
  const id = storedPictureId(url);
  return id ? storedPictureCovered(id) : url === SAMPLE;
}
