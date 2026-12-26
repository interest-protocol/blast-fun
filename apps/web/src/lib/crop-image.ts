export const CROP_MIN_SIDE = 64;

export type CropShape = Readonly<{
  /** Width over height; 1 for a square. */
  ratio: number;
  /** The result's width in pixels, for a crop this wide in the original. */
  width: (cropped: number) => number;
  /** The least height the crop itself must have in the original. */
  minHeight?: number;
  /** What a browser that cannot write WebP (Safari) writes instead: PNG keeps a transparent background. */
  fallback: "image/jpeg" | "image/png";
}>;

/**
 * The centre of a picked image at the size it is stored at, so a phone photo of many
 * megabytes is sent as a small file. The server decodes and re-encodes it again.
 */
export async function cropImage(file: Blob, { ratio, width: widthOf, minHeight = 0, fallback }: CropShape): Promise<Blob | "unreadable" | "small"> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return "unreadable";
  }
  try {
    if (bitmap.width < CROP_MIN_SIDE || bitmap.height < CROP_MIN_SIDE) return "small";
    const width = Math.min(bitmap.width, bitmap.height * ratio);
    const height = width / ratio;
    if (height < minHeight) return "small";
    const canvas = document.createElement("canvas");
    canvas.width = widthOf(width);
    canvas.height = canvas.width / ratio;
    const context = canvas.getContext("2d");
    if (!context) return "unreadable";
    context.drawImage(bitmap, (bitmap.width - width) / 2, (bitmap.height - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
    const encode = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
    const webp = await encode("image/webp");
    return (webp?.type === "image/webp" ? webp : await encode(fallback)) ?? "unreadable";
  } finally {
    bitmap.close();
  }
}
