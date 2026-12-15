import { artworkColors as c, cardCoinEdge, pnlPaint } from "../../artwork-colors.ts";

/** Pixel padlock, drawn in the same units for tiny rows and the exported card. */
export function LockArt({ className }: Readonly<{ className?: string }>) {
  return <svg className={className} viewBox="0 0 36 32" width="56" height="50" aria-hidden="true" fill={c.blastPink}>
    <path d="M5 6h1v2h2v1H6v2H5V9H3V8h2zm26 12h1v2h2v1h-2v2h-1v-2h-2v-1h2zM3 24h2v2H3z" />
    <path fill={c.goldEnd} d="M28 2h1v2h2v1h-2v2h-1V5h-2V4h2zM5 16h2v2H5z" />
    <path fill={pnlPaint.subtle} d="M11 15V7h2V5h2V3h7v2h2v2h2v8h-4V9h-2V7h-4v2h-2v6z"/>
    <path fill={c.white} d="M11 13V7h2V5h2V3h6v2h-5v2h-2v2h-1v4zM23 7h1v5h-1z" />
    <path d="M8 15h2v-2h16v2h2v12h-2v2H10v-2H8z"/>
    <path fill={pnlPaint.canvas} opacity=".35" d="M10 26h15V15h3v12h-2v2H10z"/>
    <path fill={cardCoinEdge} d="M10 14h14v1H10zm0 2h2v6h-2z"/>
    <path fill={pnlPaint.canvas} d="M15 18h2v-1h2v1h2v3h-2v4h-2v-4h-2z"/>
  </svg>;
}
