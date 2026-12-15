import { createElement } from "react";
import { createRoot } from "react-dom/client";

import { OpeningPage } from "#web/components/blast-ui/RouteFeedback.tsx";

/** The board is paused during the handoff. Its temporary preview has no
 * session, query or trading providers and leaves with the server rows. */
export function showPreview(link: HTMLAnchorElement, signal: AbortSignal) {
  const board = link.closest("[data-phone-home]");
  if (!board?.isConnected || signal.aborted) return;
  const { earlyCoin: symbol, earlyName: name, earlyPrice, earlyCap } = link.dataset;
  if (!symbol || !name) return;
  const host = document.createElement("div");
  board.append(host);
  const root = createRoot(host);
  signal.addEventListener("abort", () => {
    root.unmount();
    host.remove();
  }, { once: true });
  root.render(createElement(OpeningPage, {
    symbol,
    coin: { name, priceUsd: earlyPrice ?? null, marketCap: earlyCap ?? null },
  }));
}
