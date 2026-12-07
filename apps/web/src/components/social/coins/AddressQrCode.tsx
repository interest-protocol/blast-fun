import { useMemo } from "react";
import { qrMatrix } from "./qr";

/** The deposit address's QR code, as an SVG of dark modules. */
export function AddressQrCode({ address }: Readonly<{ address: string }>) {
  const path = useMemo(() => {
    const matrix = qrMatrix(address);
    let d = "";
    matrix.forEach((row, y) => row.forEach((dark, x) => {
      if (dark) d += `M${x} ${y}h1v1h-1z`;
    }));
    return { d, size: matrix.length };
  }, [address]);
  return (
    <svg aria-label="Deposit address QR code" role="img" width="160" height="160" shapeRendering="crispEdges" viewBox={`-4 -4 ${path.size + 8} ${path.size + 8}`}>
      <rect x="-4" y="-4" width={path.size + 8} height={path.size + 8} fill="white" />
      <path fill="black" d={path.d} />
    </svg>
  );
}
