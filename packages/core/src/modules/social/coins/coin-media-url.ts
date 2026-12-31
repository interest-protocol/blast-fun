// Public asset origins observed on Blast Home and in the partner API fixture.
// A new store must be added explicitly. Unrecognised origins stay poster-only.
const launchStores = new Set([
  "h4swpwiztxadr5wd.public.blob.vercel-storage.com",
  "p7ns5xeckaua4oov.public.blob.vercel-storage.com",
]);

/**
 * A picture Blast stored itself, and what names it: the first half of its file's name, which comes from the picture's
 * bytes alone (`square-image.ts`, `launch/media.ts`), so nothing else can appear at its address. Postgres reads it too
 * (`pictures/step.ts`).
 */
export const STORED_PICTURE = `^https://(?:${[...launchStores].map((host) => host.replaceAll(".", "\\.")).join("|")})/create-logos/(?:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/)?([a-f0-9]{32})[a-f0-9]{32}(?:\\.poster)?\\.webp$`;
const storedPicture = new RegExp(STORED_PICTURE);

export const storedPictureId = (url: string): string | null => storedPicture.exec(url)?.[1] ?? null;

/** Only launch posters carry this convention. Never probe arbitrary images for a sibling. */
export function loopUrl(url: string) {
  // Launch stores each pair under its draft UUID. Create uses the shared folder.
  const host = /^https:\/\/([a-z0-9.-]+)\/create-logos\/(?:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\/)?[a-f0-9]{64}\.poster\.webp$/.exec(url)?.[1];
  const fixture = /^\/dev\/ui\/frame\/coin-art\?asset=[0-9]{64}\.poster\.webp$/.test(url);
  return (host && launchStores.has(host)) || fixture ? url.replace(/\.poster\.webp$/, ".motion.webp") : null;
}
