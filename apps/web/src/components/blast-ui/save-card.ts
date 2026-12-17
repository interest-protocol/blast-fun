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

/** The artwork as a PNG file. */
export async function cardFile(node: SVGSVGElement, name: string): Promise<File> {
  const canvas = await cardCanvas(node);
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error("PNG unavailable")))),
  );
  return new File([png], name, { type: "image/png" });
}

/** Render the vector artwork at social sharing width, preserving its aspect ratio. */
export async function saveCard(node: SVGSVGElement, name: string, signal?: AbortSignal, share = false) {
  if (share) {
    const file = await cardFile(node, name);
    if (signal?.aborted) return;
    const files = [file];
    if (navigator.canShare?.({ files })) {
      await navigator.share({ files });
      return;
    }
  }
  const canvas = await cardCanvas(node);
  if (signal?.aborted) return;
  const a = document.createElement("a");
  a.download = name;
  a.href = canvas.toDataURL();
  a.click();
}
