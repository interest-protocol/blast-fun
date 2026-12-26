import { useMemo } from "react";
import { artworkColors } from "./artwork-colors.ts";
import { qrMatrix } from "#web/lib/qr.ts";

/** A four-module quiet zone keeps the public URL or wallet scannable over artwork. */
export function QrCode({ value, label, size = 160 }: Readonly<{ value: string; label: string; size?: number }>) {
  const path = useMemo(() => {
    const matrix = qrMatrix(value);
    let d = "";
    matrix.forEach((row, y) => row.forEach((dark, x) => {
      if (dark) d += `M${x} ${y}h1v1h-1z`;
    }));
    return { d, size: matrix.length };
  }, [value]);
  return (
    <svg aria-label={label} role="img" width={size} height={size} shapeRendering="crispEdges" viewBox={`-4 -4 ${path.size + 8} ${path.size + 8}`}>
      <rect x="-4" y="-4" width={path.size + 8} height={path.size + 8} fill={artworkColors.white} />
      <path fill={artworkColors.black} d={path.d} />
    </svg>
  );
}
