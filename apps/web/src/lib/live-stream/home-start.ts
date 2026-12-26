import { isHomePath, SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import { preloadLiveTicket } from "./live-socket-source.ts";

let startup: AbortController | undefined;

// Until the next publication, a crossing coin still streams on its previous topic.
export function phoneHomeLanes(lane: "new" | "graduating" | "graduated") {
  return lane === "graduated" ? ["graduated"] as const : ["new", "graduating"] as const;
}

export function finishHomeStart() {
  startup?.abort();
  startup = undefined;
}

/**
 * The server has already applied saved preferences and personal URL overrides.
 * Borrow the tab's normal hub until React subscribes. It owns admission, gaps,
 * visibility and replay, so no second socket or unvalidated frame queue is needed.
 */
export function startHomeMarket() {
  if (startup || typeof WebSocket === "undefined" || !isHomePath(location.pathname) || document.hidden || navigator.onLine === false) return;
  const controller = new AbortController();
  const { signal } = controller;
  startup = controller;
  const close = () => controller.abort();
  const deadline = Date.now() + 10_000;
  const expired = () => signal.aborted || Date.now() >= deadline || document.hidden || !isHomePath(location.pathname);
  const timeout = window.setTimeout(close, 10_000);
  signal.addEventListener("abort", () => window.clearTimeout(timeout));
  window.addEventListener("pagehide", close, { signal });
  window.addEventListener("popstate", close, { signal });
  document.addEventListener("visibilitychange", close, { signal });

  const begin = () => {
    if (expired()) return false;
    const lane = document.querySelector<HTMLElement>("[data-start-lane]")?.dataset.startLane;
    if (lane !== "new" && lane !== "graduating" && lane !== "graduated") return false;
    preloadLiveTicket();
    void import("#web/components/launchpad/market-stream-hub.ts").then(({ tabMarketStream }) => {
      if (expired()) return;
      const phone = window.matchMedia(SHELL_PHONE_QUERY).matches;
      const sub = tabMarketStream()?.subscribe({
        pools: [], expected: null, homeLanes: phone ? phoneHomeLanes(lane) : ["new", "graduating", "graduated"],
        listener: { state: () => {} },
      });
      if (sub) signal.addEventListener("abort", sub.stop, { once: true });
    }).catch(close);
    return true;
  };
  if (!begin() && document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", begin, { once: true, signal });
  }
}
