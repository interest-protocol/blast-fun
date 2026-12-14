import { artworkColors, brandPaint, MEME_INK } from "#web/components/blast-ui/artwork-colors.ts";
import { webConfig } from "#web/lib/server-config.ts";
import sharp from "sharp";

// Original fixture art. A moving highlight crosses a little lightning bolt.
export async function GET(request: Request) {
  const asset = new URL(request.url).searchParams.get("asset") ?? "";
  if (!webConfig().catalog || !/^[0-9]{64}\.(poster|motion)\.webp$/.test(asset)) return new Response(null, { status: 404 });
  const color = [artworkColors.blastPink, artworkColors.suiBlue, artworkColors.gain, artworkColors.flame, brandPaint.phantom][Number(asset[0]) % 5];
  const frames = asset.includes(".motion.") ? 20 : 1;
  const pixels = await Promise.all(Array.from({ length: frames }, (_, i) => {
    const svg = `<svg width="128" height="128" xmlns="http://www.w3.org/2000/svg"><rect width="128" height="128" fill="${color}"/>
      <path d="M75 10L20 75H54L44 119L108 51H71Z" fill="${MEME_INK.paper}" stroke="${MEME_INK.paper}" stroke-width="8" stroke-linejoin="round"/>
      <path d="M75 10L20 75H54L44 119L108 51H71Z" fill="${artworkColors.goldLight}" stroke="${MEME_INK.paper}" stroke-width="5" stroke-linejoin="round" transform="translate(0 -3)"/>
      <path d="M0 0H17L-40 128H-57Z" fill="${artworkColors.white}" opacity=".55" transform="translate(${i * 11 - 25} 0)"/></svg>`;
    return sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();
  }));
  const bytes = await sharp(Buffer.concat(pixels), { raw: { width: 128, height: 128 * frames, channels: 4, pageHeight: 128 } })
    .webp({ loop: 0, delay: 55 }).toBuffer();
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=300" } });
}
