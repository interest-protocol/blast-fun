import { showPreview } from "./lib/first-tap-preview";
import { watchFirstTap } from "./lib/first-tap";
import { commitPageView, restorePageView, startPageTransition } from "./lib/live-stream/page-timing-browser";

if (typeof window !== "undefined") {
  watchFirstTap(showPreview);
  commitPageView(window.location.pathname);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) restorePageView(window.location.pathname);
  });
}

export function onRouterTransitionStart(url: string) {
  startPageTransition(new URL(url, location.href).pathname, performance.now());
}
