import { createElement } from "react";
import { createRoot } from "react-dom/client";

import { OpeningPage } from "#web/components/blast-ui/RouteFeedback.tsx";

/** Render outside the hydrating tree. Copy only the shell's theme and font
 * container, never the wallet, list or any of their descendants. */
export function showPreview(link: HTMLAnchorElement, signal: AbortSignal) {
  if (!link.isConnected || signal.aborted) return;
  const { earlyCoin: symbol, earlyName: name, earlyPrice, earlyCap } = link.dataset;
  if (!symbol || !name) return;
  const shell = link.closest<HTMLElement>("[data-blast-ui]");
  const host = shell ? shell.cloneNode(false) as HTMLElement : document.createElement("div");
  host.style.display = "contents";
  document.body.append(host);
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
