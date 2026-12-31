import { z } from "zod";

import { loopUrl } from "@blast/core/modules/social/coins/coin-media-url.ts";

const ENDPOINT = "https://api.openai.com/v1/moderations";
const TIMEOUT_MS = 6_000;
/** Our uploads stay under this (`square-image.ts`). */
const LOOP_MAX_BYTES = 8 * 1024 * 1024;

// Plain `violence` also flags a cartoon holding a sword, which is most of a meme coin's art.
const answer = z.object({
  results: z.array(z.object({
    categories: z.object({ sexual: z.boolean(), "violence/graphic": z.boolean(), "self-harm": z.boolean() }),
  })).length(1),
});

/** The service could not read this picture: asking again soon may help, asking for ever does not. */
export class PictureUnreadable extends Error {
  override name = "PictureUnreadable";
}

/** The service does not take the key: no picture gets an answer until someone sets another one. */
export class PictureKeyRefused extends Error {
  override name = "PictureKeyRefused";
}

/** The day whose places these were ended before anything was sent. */
export class PictureDayOver extends Error {
  override name = "PictureDayOver";
}

/** Whether a published coin's picture shows nudity, gore or self-harm. Throws one of the three above, or anything else while the service is away. `mayAsk` is looked at as the requests go out: a loop's frames take a moment. */
export type PictureCheck = (url: string, mayAsk: () => boolean) => Promise<boolean>;

/** A moving picture's first, middle and last frames, as the service reads a still one only. */
async function loopFrames(url: string, signal: AbortSignal, fetcher: typeof fetch): Promise<readonly string[]> {
  const response = await fetcher(url, { redirect: "error", signal });
  const size = Number(response.headers.get("content-length"));
  if (!response.ok || !(size > 0 && size <= LOOP_MAX_BYTES)) {
    await response.body?.cancel().catch(() => undefined);
    throw new PictureUnreadable(`loop ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  try {
    const { default: sharp } = await import("sharp");
    const last = ((await sharp(bytes).metadata()).pages ?? 1) - 1;
    const pages = [...new Set([0, Math.floor(last / 2), last])];
    const stills = await Promise.all(pages.map((page) => sharp(bytes, { page }).flatten({ background: "#fff" }).jpeg({ quality: 85 }).toBuffer()));
    return stills.map((still) => `data:image/jpeg;base64,${still.toString("base64")}`);
  } catch {
    throw new PictureUnreadable("loop frames");
  }
}

/**
 * OpenAI's free moderation service (Jose, 2026-12-30). It gets the picture's public address, or a loop's frames, and
 * nothing about the coin, its wallet or its account.
 */
export function openAiPictureCheck(apiKey: string, fetcher: typeof fetch = fetch): PictureCheck {
  async function covers(image: string, signal: AbortSignal): Promise<boolean> {
    const response = await fetcher(ENDPOINT, {
      method: "POST",
      redirect: "error",
      signal,
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model: "omni-moderation-latest", input: [{ type: "image_url", image_url: { url: image } }] }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 400) throw new PictureUnreadable("moderation 400");
      if (response.status === 401 || response.status === 403) throw new PictureKeyRefused(`moderation ${response.status}`);
      throw new Error(`moderation ${response.status}`);
    }
    return Object.values(answer.parse(await response.json()).results[0]!.categories).some(Boolean);
  }

  return async (url, mayAsk) => {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const loop = url.endsWith(".motion.webp") ? url : loopUrl(url);
    const images = loop ? await loopFrames(loop, signal, fetcher) : [url];
    if (!mayAsk()) throw new PictureDayOver();
    const answers = await Promise.allSettled(images.map((image) => covers(image, signal)));
    // One bad frame is enough, whatever became of the others.
    if (answers.some((one) => one.status === "fulfilled" && one.value)) return true;
    const failed = answers.find((one) => one.status === "rejected");
    if (failed) throw failed.reason;
    return false;
  };
}
