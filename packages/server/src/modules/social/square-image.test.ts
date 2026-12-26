import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { CREATE_LOGO_FOLDER, CREATE_LOGO_IMAGE } from "@blast/server/modules/social/create/logo.ts";
import { PROFILE_PICTURE_IMAGE } from "@blast/server/modules/social/profile-edit/picture.ts";
import { PROFILE_PICTURE_FOLDER } from "@blast/server/modules/social/profile-edit/store.ts";
import { sanitizeSquareImage, squareImagePath, storeSquareImage } from "@blast/server/modules/social/square-image.ts";

test("UI-99: one square-image pipeline, each use with its own limits (picture 400 px, logo 512 px)", async () => {
  const { default: sharp } = await import("sharp");
  const jpeg = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#d61b70" } })
    .withMetadata({ exif: { IFD0: { Artist: "someone" } } }).jpeg().toBuffer();
  for (const [limits, side] of [[PROFILE_PICTURE_IMAGE, 400], [CREATE_LOGO_IMAGE, 512]] as const) {
    const result = await sanitizeSquareImage(jpeg, "image/jpeg", limits);
    assert.ok(result.ok);
    assert.equal(result.contentType, "image/webp");
    const meta = await sharp(result.bytes).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height, meta.exif], ["webp", side, side, undefined]);
    // The same refusals and reasons for both uses.
    assert.deepEqual(await sanitizeSquareImage(jpeg, "image/png", limits), { ok: false, reason: "type" });
    assert.deepEqual(await sanitizeSquareImage(jpeg, null, limits), { ok: false, reason: "type" });
    assert.deepEqual(await sanitizeSquareImage(Buffer.from("<svg/>"), "image/svg+xml", limits), { ok: false, reason: "type" });
    assert.deepEqual(await sanitizeSquareImage(Buffer.alloc(0), "image/jpeg", limits), { ok: false, reason: "type" });
    assert.deepEqual(await sanitizeSquareImage(Buffer.alloc(limits.maxBytes + 1, 0xff), "image/jpeg", limits), { ok: false, reason: "type" });
    const tiny = await sharp({ create: { width: 63, height: 200, channels: 3, background: "#fff" } }).png().toBuffer();
    assert.deepEqual(await sanitizeSquareImage(tiny, "image/png", limits), { ok: false, reason: "dimensions" });
    const broken = Buffer.concat([jpeg.subarray(0, 64), Buffer.alloc(64)]);
    assert.deepEqual(await sanitizeSquareImage(broken, "image/jpeg", limits), { ok: false, reason: "undecodable" });
    const stillWebp = await sharp({ create: { width: 80, height: 80, channels: 4, background: "#fff" } }).webp().toBuffer();
    assert.ok((await sanitizeSquareImage(stillWebp, "image/webp", limits)).ok);
  }
});

test("UI-99: a stored square is content addressed under its use's folder; a failing or non-https store answers null", async () => {
  const bytes = Buffer.from("pixels");
  const sha = createHash("sha256").update(bytes).digest("hex");
  const writes: string[] = [];
  const store = { write: async (path: string) => { writes.push(path); return { url: `https://blob.example/${path}` }; } };
  assert.equal(await storeSquareImage(store as never, PROFILE_PICTURE_FOLDER, { bytes, contentType: "image/webp" }), `https://blob.example/social-pictures/${sha}.webp`);
  assert.equal(await storeSquareImage(store as never, CREATE_LOGO_FOLDER, { bytes, contentType: "image/webp" }), `https://blob.example/create-logos/${sha}.webp`);
  assert.deepEqual(writes, [`social-pictures/${sha}.webp`, `create-logos/${sha}.webp`]);
  assert.equal(squareImagePath("create-logos", "ab"), "create-logos/ab.webp");
  const failing = { write: async () => { throw new Error("down"); } };
  assert.equal(await storeSquareImage(failing as never, PROFILE_PICTURE_FOLDER, { bytes, contentType: "image/webp" }), null);
  const plain = { write: async () => ({ url: "http://blob.example/x.webp" }) };
  assert.equal(await storeSquareImage(plain as never, CREATE_LOGO_FOLDER, { bytes, contentType: "image/webp" }), null);
});

test("coin loops preserve frames in a bounded sibling while the public URL stays a still", async () => {
  const { default: sharp } = await import("sharp");
  const source = (last: number, frames = 2) => sharp(Buffer.concat(Array.from({ length: frames }, (_, i) =>
    Buffer.alloc(96 * 64 * 3, i % 2 ? last : 0))), { raw: { width: 96, height: frames * 64, channels: 3, pageHeight: 64 } });
  const urls = new Set<string>();
  for (const format of ["gif", "webp"] as const) {
    const bytes = await source(format === "gif" ? 255 : 180)[format]({ delay: [90, 120] }).toBuffer();
    const result = await sanitizeSquareImage(bytes, "image/" + format, CREATE_LOGO_IMAGE);
    assert.ok(result.ok && result.motion);
    const poster = await sharp(result.bytes).metadata();
    const loop = await sharp(result.motion, { animated: true }).metadata();
    assert.deepEqual([poster.pages ?? 1, poster.width, poster.height], [1, 512, 512]);
    assert.deepEqual([loop.pages, loop.pageHeight, loop.width, loop.delay], [2, 192, 192, [90, 120]]);
    const paths: string[] = [];
    const url = await storeSquareImage({ write: async path => {
      paths.push(path);
      return { url: "https://assets.example/" + path };
    } }, CREATE_LOGO_FOLDER, result);
    assert.match(url!, /create-logos\/[a-f0-9]{64}\.poster\.webp$/);
    assert.equal(paths[1], paths[0]!.replace(".poster.", ".motion."));
    urls.add(url!);
    assert.equal((await sanitizeSquareImage(bytes, "image/" + format, PROFILE_PICTURE_IMAGE)).ok, false);
  }
  assert.equal(urls.size, 2);
  for (const bytes of [await source(255).gif({ delay: [4000, 4000] }).toBuffer(),
    await source(255, 61).gif({ delay: 50 }).toBuffer()]) {
    assert.deepEqual(await sanitizeSquareImage(bytes, "image/gif", CREATE_LOGO_IMAGE), { ok: false, reason: "animated" });
  }
});

test("a failed motion upload retires its draft poster and never returns a broken pair", async () => {
  const key = "create-logos/draft/" + "a".repeat(64) + ".webp";
  const retired: string[] = [];
  const url = await storeSquareImage({ async write(path) {
    if (path.endsWith(".motion.webp")) throw new Error("offline");
    return { url: "https://assets.example/" + path };
  } }, CREATE_LOGO_FOLDER, { bytes: Buffer.from("poster"), motion: Buffer.from("loop"), contentType: "image/webp" },
  key, async poster => { retired.push(poster); });
  assert.equal(url, null);
  assert.deepEqual(retired, ["https://assets.example/" + key.replace(".webp", ".poster.webp")]);
});
