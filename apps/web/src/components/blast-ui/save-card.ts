/** Render a 400 × 280 Blast card at three times its display resolution. */
export async function saveCard(node: SVGSVGElement, name: string, signal?: AbortSignal, share = false) {
  const image = new Image();
  image.src =
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(new XMLSerializer().serializeToString(node));
  await image.decode();
  if (signal?.aborted) return;
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 840;
  canvas.getContext("2d")!.drawImage(image, 0, 0, 1200, 840);
  if (share) {
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(Error("PNG unavailable")))),
    );
    if (signal?.aborted) return;
    const files = [new File([png], name, { type: "image/png" })];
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
