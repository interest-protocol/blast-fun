const weights = [700, 800, 900] as const;
export function fontCss(data?: readonly string[]) {
  if (!data) return "";
  const faces = weights.map((weight, i) => {
    const font = data[i];
    if (!font || !/^[A-Za-z0-9+/=]+$/.test(font)) return "";
    return `@font-face{font-family:Inter;font-weight:${weight};font-style:${weight === 900 ? "italic" : "normal"};src:url(data:font/woff2;base64,${font}) format("woff2")}`;
  });
  return faces.join("");
}

// SVG images cannot use document fonts. Embed the local Inter cuts on export.
let fonts: Promise<string[]> | undefined;
export async function loadFonts() {
  fonts ??= Promise.all(weights.map(async weight => {
    const response = await fetch(`/social/inter/${weight}.woff2`);
    if (!response.ok) throw new Error("Could not read the card font.");
    return btoa(String.fromCharCode(...new Uint8Array(await response.arrayBuffer())));
  }));
  try { return await fonts; } catch { fonts = undefined; return undefined; }
}
