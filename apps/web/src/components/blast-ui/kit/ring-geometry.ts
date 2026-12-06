/**
 * The hairline of background between the tile's edge and the inner edge of the ring's
 * stroke. The ring has to read as the tile's own outline, so this stays under a pixel:
 * any more and a dark band opens up between the artwork and the ring.
 */
const RING_GAP = 0.75;

/**
 * The rounded-square ring path, traced from the tile it wraps so the two can never drift
 * apart. `tile` and `radius` are the tile's side and corner as kit.css sets them, `box` is
 * the SVG's side there, and `stroke` its width; the path is the stroke's centre line, which
 * sits `RING_GAP + stroke / 2` outside the tile and carries the tile's corner plus the same
 * offset. Drawing starts at top centre and runs clockwise, so a dash fills from 12 o'clock.
 */
export function ringPath(box: number, tile: number, radius: number, stroke: number): string {
  const out = RING_GAP + stroke / 2;
  const side = tile + out * 2;
  const i = (box - side) / 2;
  const r = radius + out;
  const n = (v: number) => String(Math.round(v * 1000) / 1000);
  const [a, b, c] = [i + side / 2, i + side, i + r];
  return `M${n(a)} ${n(i)}H${n(b - r)}A${n(r)} ${n(r)} 0 0 1 ${n(b)} ${n(c)}V${n(b - r)}A${n(r)} ${n(r)} 0 0 1 ${n(b - r)} ${n(b)}H${n(c)}A${n(r)} ${n(r)} 0 0 1 ${n(i)} ${n(b - r)}V${n(c)}A${n(r)} ${n(r)} 0 0 1 ${n(c)} ${n(i)}Z`;
}
