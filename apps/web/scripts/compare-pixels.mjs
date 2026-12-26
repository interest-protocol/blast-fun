/** A colour channel may drift this much between two paints. Less than the smallest step between two of our surfaces. */
const DRIFT = 2;

/** How many pixels two RGB pictures differ by. Every pixel, when the sizes differ. */
export function countChanged(a, b) {
  if (a.width !== b.width || a.height !== b.height) return Math.max(a.width * a.height, b.width * b.height);
  let changed = 0;
  for (let i = 0; i < a.data.length; i += 3) {
    if (Math.abs(a.data[i] - b.data[i]) > DRIFT || Math.abs(a.data[i + 1] - b.data[i + 1]) > DRIFT || Math.abs(a.data[i + 2] - b.data[i + 2]) > DRIFT) changed++;
  }
  return changed;
}
