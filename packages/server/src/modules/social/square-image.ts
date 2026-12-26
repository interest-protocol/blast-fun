import { createHash } from "node:crypto";

import type { LaunchAssetStore } from "@blast/server/modules/launch-assets/store.ts";

/**
 * The social uploads that become a square picture in the public launch-asset
 * store (the profile picture, a Create coin logo), or a wide one (a sale's
 * cover, R3-24): one pipeline, each use with its own limits. The bytes must
 * be the declared PNG, JPEG, GIF or WebP, the decoder must accept them, and they
 * must be still unless the coin-logo policy allows a bounded loop; the orientation is applied,
 * the centre of the stored shape is kept, and a fresh WebP without any
 * metadata block (EXIF, ICC, XMP, text) is written, so nothing but pixels is
 * ever served back. SVG is never accepted.
 */

export const SQUARE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type SquareImageType = (typeof SQUARE_IMAGE_TYPES)[number];

/** Why an upload was refused (the `reason` of `invalid_image` / `invalid_logo`). */
export type SquareImageRejection = "type" | "undecodable" | "animated" | "dimensions";

export type SquareImageLimits = Readonly<{
  /** The types this use accepts (a subset of `SQUARE_IMAGE_TYPES`). */
  types: readonly string[];
  maxBytes: number;
  minSide: number;
  /** The largest side the input may decode to (bounds the decoding work). */
  maxSide: number;
  /** The stored square's side in pixels (the stored image's width when `height` is set). */
  side: number;
  /** A wide image's stored height (a sale cover is 1536 × 512); absent for a square. */
  height?: number;
  /** WebP quality of the stored square. */
  quality: number;
  allowMotion?: boolean;
}>;

export type SquareImageResult =
  /** `source`: the upload's size as shown, after its EXIF orientation (which `rotate()` applies). */
  | Readonly<{ ok: true; bytes: Buffer; motion?: Buffer; contentType: "image/webp"; source: Readonly<{ width: number; height: number }> }>
  | Readonly<{ ok: false; reason: SquareImageRejection }>;

const FORMATS: Readonly<Record<SquareImageType, string>> = { "image/png": "png", "image/jpeg": "jpeg", "image/webp": "webp", "image/gif": "gif" };

/** The image type the bytes' signature says, or null. */
export function sniffSquareImageType(bytes: Uint8Array): SquareImageType | null {
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Decodes an upload under `limits` and writes the stored square, or says why it was refused. */
export async function sanitizeSquareImage(bytes: Uint8Array, declared: string | null, limits: SquareImageLimits): Promise<SquareImageResult> {
  const type = limits.types.includes(declared ?? "") && Object.hasOwn(FORMATS, declared ?? "") ? (declared as SquareImageType) : null;
  if (!type || bytes.length === 0 || bytes.length > limits.maxBytes || sniffSquareImageType(bytes) !== type) return { ok: false, reason: "type" };
  const { default: sharp } = await import("sharp");
  const input = Buffer.from(bytes);
  const limitInputPixels = limits.maxSide * limits.maxSide;
  let metadata;
  try {
    metadata = await sharp(input, { failOn: "error", limitInputPixels, animated: true }).metadata();
  } catch {
    return { ok: false, reason: "undecodable" };
  }
  if (metadata.format !== FORMATS[type]) return { ok: false, reason: "type" };
  const frames = metadata.pages ?? 1;
  const { width = 0, height = 0, pageHeight = height, delay = [] } = metadata;
  if (frames > 1 && (!limits.allowMotion || (type !== "image/gif" && type !== "image/webp") ||
    frames > 60 || delay.length !== frames || delay.some(ms => ms < 20) ||
    delay.reduce((sum, ms) => sum + ms, 0) > 6000 || height !== frames * pageHeight ||
    width * height > 12_000_000 || (metadata.orientation ?? 1) !== 1)) return { ok: false, reason: "animated" };
  const within = (side: number) => side >= limits.minSide && side <= limits.maxSide;
  if (!within(width) || !within(pageHeight)) return { ok: false, reason: "dimensions" };
  try {
    // Only the poster travels through metadata and the normal CDN path.
    // Re-encode every frame, and refuse a loop the encoder collapsed to a still.
    let motion: Buffer | undefined;
    if (frames > 1) {
      motion = await sharp(input, { animated: true, failOn: "error", limitInputPixels })
        .resize(192, 192, { fit: "cover", position: "centre" })
        .webp({ quality: 78, loop: 0, delay, effort: 3 }).timeout({ seconds: 4 }).toBuffer();
      if (motion.length > 384 * 1024 || ((await sharp(motion).metadata()).pages ?? 1) < 2)
        return { ok: false, reason: "animated" };
    }
    const output = await sharp(input, { failOn: "error", limitInputPixels })
      .rotate()
      .resize(limits.side, limits.height ?? limits.side, { fit: "cover", position: "centre" })
      .webp({ quality: limits.quality })
      .toBuffer();
    // EXIF orientations 5 to 8 turn the picture a quarter: its shown width is the decoded height.
    const turned = (metadata.orientation ?? 1) >= 5;
    return { ok: true, bytes: output, ...(motion ? { motion } : {}), contentType: "image/webp", source: turned ? { width: height, height: width } : { width, height: pageHeight } };
  } catch {
    return { ok: false, reason: "undecodable" };
  }
}

/**
 * Writes a sanitized image at its content address by default, or at an explicit key, and
 * answers its https URL, or null when the store failed or answered anything
 * else (the caller's `…_upload_unavailable`).
 */
export async function storeSquareImage(
  store: Pick<LaunchAssetStore, "write">,
  folder: string,
  image: Readonly<{ bytes: Buffer; motion?: Buffer; contentType: "image/webp" }>,
  key = squareImageContentKey(folder, image.bytes, image.motion),
  retirePartial?: (poster: string) => Promise<void>,
): Promise<string | null> {
  let url: string;
  try {
    const poster = image.motion ? key.replace(/\.webp$/, ".poster.webp") : key;
    url = (await store.write(poster, image.bytes, image.contentType)).url;
    if (image.motion) {
      try {
        await store.write(key.replace(/\.webp$/, ".motion.webp"), image.motion, image.contentType);
      } catch {
        // Only draft-owned uploads have unique keys. Shared content addresses may already be live.
        await retirePartial?.(url);
        return null;
      }
    }
  } catch {
    return null;
  }
  return /^https:\/\/[^\s]{1,2040}$/.test(url) ? url : null;
}

export function imageFingerprint(bytes: Buffer, motion?: Buffer): string {
  const hash = createHash("sha256").update(bytes);
  if (motion) hash.update(motion);
  return hash.digest("hex");
}

export function squareImageContentKey(folder: string, bytes: Buffer, motion?: Buffer): string {
  return squareImagePath(folder, imageFingerprint(bytes, motion));
}

/** A stored square's path in the public store: its content address under `folder`. */
export function squareImagePath(folder: string, sha256: string): string {
  return `${folder}/${sha256}.webp`;
}
