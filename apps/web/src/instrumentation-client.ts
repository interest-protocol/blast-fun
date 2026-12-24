import "./lib/listed-coins-from-code.ts";
import { commitPageView, restorePageView, startPageTransition } from "./lib/live-stream/page-timing-browser";

if (typeof window !== "undefined") {
  commitPageView(window.location.pathname);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) restorePageView(window.location.pathname);
  });
}

export function onRouterTransitionStart(url: string) {
  startPageTransition(new URL(url, location.href).pathname, performance.now());
}
