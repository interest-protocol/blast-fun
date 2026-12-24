// The forms, the QR code and the bridge are not part of a page's first load.
export const loadWallet = () => import("./OpenWallet.tsx");

/** A signed-in trader's wallet code is here before its press: once the page has settled, or the portfolio opens. */
export function warmWallet(): void {
  loadWallet().catch(() => undefined);
}
