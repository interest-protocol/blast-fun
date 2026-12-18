/**
 * The code points a TrueType font maps, from its `cmap` table (format 12, else format 4). The unfurl image loads
 * Inter alone, so text it cannot draw (CJK, emoji) would rasterize as "no glyph" boxes; the renderer drops those
 * characters instead. resvg-js exposes no glyph lookup, hence this small reader.
 */
export function fontCoverage(font: Buffer): (codePoint: number) => boolean {
  const ranges = cmapRanges(font);
  return (codePoint) => {
    let low = 0;
    let high = ranges.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const [start, end] = ranges[middle]!;
      if (codePoint < start) high = middle - 1;
      else if (codePoint > end) low = middle + 1;
      else return true;
    }
    return false;
  };
}

function cmapRanges(font: Buffer): (readonly [number, number])[] {
  const tables = font.readUInt16BE(4);
  let cmap = -1;
  for (let i = 0; i < tables; i++) {
    const record = 12 + i * 16;
    if (font.toString("latin1", record, record + 4) === "cmap") cmap = font.readUInt32BE(record + 8);
  }
  if (cmap < 0) return [];
  let format4 = -1;
  for (let i = 0; i < font.readUInt16BE(cmap + 2); i++) {
    const subtable = cmap + font.readUInt32BE(cmap + 4 + i * 8 + 4);
    const format = font.readUInt16BE(subtable);
    if (format === 12) return format12(font, subtable);
    if (format === 4 && format4 < 0) format4 = subtable;
  }
  return format4 < 0 ? [] : format4Ranges(font, format4);
}

function format12(font: Buffer, at: number) {
  const ranges: (readonly [number, number])[] = [];
  for (let group = 0; group < font.readUInt32BE(at + 12); group++) {
    const record = at + 16 + group * 12;
    ranges.push([font.readUInt32BE(record), font.readUInt32BE(record + 4)]);
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

function format4Ranges(font: Buffer, at: number) {
  const segments = font.readUInt16BE(at + 6) / 2;
  const ranges: (readonly [number, number])[] = [];
  for (let i = 0; i < segments; i++) {
    const end = font.readUInt16BE(at + 14 + i * 2);
    const start = font.readUInt16BE(at + 16 + segments * 2 + i * 2);
    if (start !== 0xffff) ranges.push([start, end]);
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}
