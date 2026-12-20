async function prepareImage(source: string, maxSize = 1024, timeoutMs?: number): Promise<string> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.referrerPolicy = "no-referrer";
  image.src = source;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    if (timeoutMs) {
      await Promise.race([image.decode(), new Promise<never>((_, reject) => {
        timeout = setTimeout(() => { image.src = ""; reject(new Error("Image took too long to load.")); }, timeoutMs);
      })]);
    } else {
      await image.decode();
    }
  } finally {
    clearTimeout(timeout);
  }
  if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 40_000_000) throw new Error("Image dimensions are too large.");
  const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image could not render.");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

/** Icons from metadata may be unavailable or disallow CORS; keep the card usable. */
export async function prepareCoinIcon(source: string | null | undefined, maxSize = 128): Promise<string | undefined> {
  if (!source || !/^(https:\/\/|\/(?!\/)|data:image\/(png|jpeg|webp|svg\+xml)[;,])/.test(source)) return undefined;
  try {
    return await prepareImage(source, maxSize, 5_000);
  } catch {
    return undefined;
  }
}
