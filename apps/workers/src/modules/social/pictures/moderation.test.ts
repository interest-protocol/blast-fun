import assert from "node:assert/strict";
import test from "node:test";

import sharp from "sharp";

import { openAiPictureCheck, PictureDayOver, PictureKeyRefused, PictureUnreadable } from "./moderation.ts";

const STORE = "https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/";
const STILL = `${STORE}${"a".repeat(64)}.webp`;
const LOOP = `${STORE}${"b".repeat(64)}`;
const said = (flags: Partial<Record<"sexual" | "violence/graphic" | "self-harm" | "violence", boolean>> = {}) =>
  Response.json({ results: [{ categories: { sexual: false, violence: false, "violence/graphic": false, "self-harm": false, ...flags } }] });

/** Every image the service was sent, and `answer`'s reply to each. */
function service(answer: (image: string, n: number) => Response, loop?: Buffer) {
  const sent: string[] = [];
  const fetcher = (async (input: string, init?: RequestInit) => {
    if (init?.method !== "POST") return new Response(new Uint8Array(loop!), { headers: { "content-length": String(loop!.length) } });
    assert.equal(input, "https://api.openai.com/v1/moderations");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer key");
    const body = JSON.parse(String(init.body)) as { input: [{ image_url: { url: string } }] };
    assert.deepEqual(Object.keys(body).sort(), ["input", "model"], "nothing but the picture is sent");
    sent.push(body.input[0].image_url.url);
    return answer(body.input[0].image_url.url, sent.length);
  }) as typeof fetch;
  const ask = openAiPictureCheck("key", fetcher);
  return { sent, check: (url: string, mayAsk = () => true) => ask(url, mayAsk) };
}

test("a still picture is asked about by its address, and only nudity, gore and self-harm cover it", async () => {
  for (const flag of ["sexual", "violence/graphic", "self-harm"] as const) assert.equal(await service(() => said({ [flag]: true })).check(STILL), true);
  const cartoon = service(() => said({ violence: true }));
  assert.equal(await cartoon.check(STILL), false);
  assert.deepEqual(cartoon.sent, [STILL]);
});

test("a moving picture is judged by its first, middle and last frames, and one bad frame is enough", async () => {
  const frame = (r: number) => sharp({ create: { width: 8, height: 8, channels: 3, background: { r, g: 0, b: 0 } } }).png().toBuffer();
  const loop = await sharp(await Promise.all([0, 60, 120, 180, 240].map(frame)), { join: { animated: true } }).webp({ loop: 0 }).toBuffer();
  const last = service((_, n) => n === 3 ? said({ sexual: true }) : n === 1 ? new Response(null, { status: 500 }) : said(), loop);
  assert.equal(await last.check(`${LOOP}.poster.webp`), true, "a frame that failed does not hide one that was flagged");
  assert.equal(last.sent.length, 3);
  assert.equal(new Set(last.sent).size, 3);
  assert.ok(last.sent.every((image) => image.startsWith("data:image/jpeg;base64,")));
  assert.equal(await service(() => said(), loop).check(`${LOOP}.poster.webp`), false);
  const direct = service(() => said(), loop);
  assert.equal(await direct.check(`${LOOP}.motion.webp`), false);
  assert.equal(direct.sent.length, 3, "a coin may name the moving file itself");
});

test("a picture the service cannot read, a refused key and the service being away are told apart", async () => {
  await assert.rejects(service(() => new Response(null, { status: 400 })).check(STILL), PictureUnreadable);
  for (const status of [401, 403]) await assert.rejects(service(() => new Response(null, { status })).check(STILL), PictureKeyRefused);
  for (const status of [429, 503]) {
    await assert.rejects(service(() => new Response(null, { status })).check(STILL), (error) => error instanceof Error && !(error instanceof PictureUnreadable) && !(error instanceof PictureKeyRefused));
  }
  await assert.rejects(service(() => said(), Buffer.from("not a picture")).check(`${LOOP}.poster.webp`), PictureUnreadable);
});

test("a day that ended while a loop's frames were read sends none of them", async () => {
  const frame = (r: number) => sharp({ create: { width: 8, height: 8, channels: 3, background: { r, g: 0, b: 0 } } }).png().toBuffer();
  const loop = await sharp(await Promise.all([0, 120].map(frame)), { join: { animated: true } }).webp({ loop: 0 }).toBuffer();
  const late = service(() => said(), loop);
  // It ends right after the file is here, so a look before its frames are read would still say yes.
  let over = false;
  setImmediate(() => { over = true; });
  await assert.rejects(late.check(`${LOOP}.poster.webp`, () => !over), PictureDayOver);
  assert.deepEqual(late.sent, []);
});
