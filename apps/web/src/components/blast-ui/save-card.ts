/** Draw the vector artwork at social sharing width, preserving its aspect ratio. */
export async function cardCanvas(node: SVGSVGElement): Promise<HTMLCanvasElement> {
  const image = new Image();
  image.src =
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(new XMLSerializer().serializeToString(node));
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = Math.round(canvas.width * image.naturalHeight / image.naturalWidth);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function canvasFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  return new Promise<File>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(new File([b], name, { type: "image/png" })) : reject(Error("PNG unavailable")))),
  );
}

/** The artwork as a PNG file. */
export async function cardFile(node: SVGSVGElement, name: string): Promise<File> {
  return canvasFile(await cardCanvas(node), name);
}

/** Render the vector artwork at social sharing width, preserving its aspect ratio. */
export async function saveCard(node: SVGSVGElement, name: string, signal?: AbortSignal, share = false) {
  const canvas = await cardCanvas(node);
  if (signal?.aborted) return;
  if (share) {
    const files = [await canvasFile(canvas, name)];
    if (signal?.aborted) return;
    if (navigator.canShare?.({ files })) {
      await navigator.share({ files });
      return;
    }
  }
  const a = document.createElement("a");
  a.download = name;
  a.href = canvas.toDataURL();
  a.click();
}
