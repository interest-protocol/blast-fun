import { LIVE_TIMING_PATH } from "./live-timing";
import { timedPage, type PageTiming, type TimedPage } from "./page-timing";

let currentPath: string | undefined;
let transition: { path: string; start: number } | undefined;
let finishView: (() => void) | undefined;

function send(report: PageTiming) {
  const body = JSON.stringify(report);
  try {
    if (navigator.sendBeacon?.(LIVE_TIMING_PATH, body)) return;
  } catch { /* Fall back to keepalive when the browser rejects a beacon. */ }
  void fetch(LIVE_TIMING_PATH, { method: "POST", body, keepalive: true }).catch(() => {});
}

function observeInteraction(start: number) {
  let longest: number | null = null;
  let observer: PerformanceObserver | undefined;
  const read = (entries: PerformanceEntry[]) => {
    for (const entry of entries) {
      if (entry.startTime < start || !("interactionId" in entry) || !entry.interactionId) continue;
      longest = Math.max(longest ?? 0, Math.round(entry.duration));
    }
  };
  if (globalThis.PerformanceObserver?.supportedEntryTypes.includes("event")) {
    observer = new PerformanceObserver((list) => read(list.getEntries()));
    // Browsers buffer slow events before the observer starts. Capture events
    // down to the API's minimum supported threshold for the rest of the visit.
    const options: PerformanceObserverInit & { durationThreshold: number } = { type: "event", buffered: true, durationThreshold: 16 };
    observer.observe(options);
  }
  return () => {
    if (observer) {
      read(observer.takeRecords());
      observer.disconnect();
    }
    return longest;
  };
}

function overlaps(rect: DOMRect, width: number, height: number, x = 0, y = 0) {
  return rect.width > 0 && rect.height > 0 &&
    rect.left + x < width && rect.right + x > 0 &&
    rect.top + y < height && rect.bottom + y > 0;
}

type Viewport = Readonly<{ width: number; height: number; x: number; y: number }>;

function currentViewport(): Viewport {
  return { width: window.innerWidth, height: window.innerHeight, x: window.scrollX, y: window.scrollY };
}

function timingRect(slot: HTMLElement) {
  // Carousel slides with aria-hidden stay mounted outside the active view.
  if (slot.closest('[hidden], [inert], [aria-hidden="true"]')) return;
  // A loading hero has no box of its own. Its template shares its parent's place.
  const box = slot instanceof HTMLTemplateElement ? slot.parentElement : slot;
  return box?.getBoundingClientRect();
}

function numberSettled(slot: HTMLElement, age: number) {
  const maxAge = Number(slot.dataset.timingMaxAgeMs);
  return slot.dataset.timingState === "settled" && !(maxAge > 0 && age > maxAge);
}

function numberAge(slot: HTMLElement, now: number) {
  const stamp = Number(slot.dataset.timingAsOf);
  return stamp > 0 && stamp <= now ? now - stamp : null;
}

function readVisibleNumbers(root: Element, initial: Viewport | null, previousAge: number | null) {
  const viewport = currentViewport();
  const now = Date.now();
  let age = previousAge;
  let initialSlots = 0;
  let settled = true;
  const slots = [...root.querySelectorAll<HTMLElement>("[data-timing-state]")];
  if (root instanceof HTMLElement && root.dataset.timingState) slots.unshift(root);
  for (const slot of slots) {
    const rect = timingRect(slot);
    if (!rect) continue;
    const ageMs = numberAge(slot, now);
    if (initial && overlaps(rect, initial.width, initial.height, viewport.x - initial.x, viewport.y - initial.y)) {
      initialSlots += 1;
      settled = settled && numberSettled(slot, ageMs ?? 0);
    }
    if (ageMs !== null && overlaps(rect, viewport.width, viewport.height)) age = Math.max(age ?? 0, ageMs);
  }
  return { ready: initialSlots > 0 && settled, age };
}

function openView(page: TimedPage, start: number) {
  let ready: number | null = null;
  let age: number | null = null;
  let frame = 0;
  let finished = false;
  let root: Element | undefined;
  let observedRoot: Element | undefined;
  const initialViewport = currentViewport();
  const finishInteraction = observeInteraction(performance.now());

  const measure = () => {
    frame = 0;
    if (finished || document.visibilityState !== "visible") return;
    if (!root?.isConnected || !root.getClientRects().length) {
      root = [...document.querySelectorAll(`[data-timed-page="${page}"]`)]
        .find((candidate) => candidate.getClientRects().length);
    }
    if (!root) return;
    if (ready === null && root !== observedRoot) {
      observedRoot = root;
      observer.disconnect();
      observer.observe(root, observerOptions);
    }
    const sample = readVisibleNumbers(root, ready === null ? initialViewport : null, age);
    age = sample.age;
    if (sample.ready) {
      ready = Math.round(performance.now() - start);
      observer.disconnect();
    }
  };
  const schedule = () => {
    if (!frame && !finished) frame = window.requestAnimationFrame(measure);
  };
  const observer = new MutationObserver(schedule);
  const observerOptions = {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ["data-timed-page", "data-timing-state", "data-timing-as-of", "data-timing-max-age-ms", "hidden", "inert", "aria-hidden"],
  };
  observer.observe(document.documentElement, observerOptions);
  const timer = window.setInterval(schedule, 1_000);
  schedule();

  function finish() {
    if (finished) return;
    finished = true;
    observer.disconnect();
    clearInterval(timer);
    window.cancelAnimationFrame(frame);
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", finish);
    send({ page, ready_ms: ready, worst_age_ms: age, interaction_ms: finishInteraction() });
  }
  function hidden() {
    if (document.visibilityState === "hidden") finish();
  }
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", finish);
  return finish;
}

export function startPageTransition(path: string, start: number) {
  transition = { path, start };
}

/** Start a view only after the new pathname commits. Query changes keep the same view. */
export function commitPageView(path: string, sample = Math.random) {
  if (path === currentPath) return;
  const page = timedPage(path);
  const beganAt = transition && (transition.path === path ||
    (transition.path.startsWith("/coin/") && path.startsWith("/presale/"))) ? transition.start : undefined;
  const start = beganAt ?? (currentPath === undefined ? 0 : performance.now());
  currentPath = path;
  transition = undefined;
  finishView?.();
  const eligible = page && (page !== "home" || document.documentElement.hasAttribute("data-social-home"));
  finishView = eligible && document.visibilityState === "visible" && sample() < 0.1
    ? openView(page, start)
    : undefined;
}

export function restorePageView(path: string) {
  currentPath = undefined;
  startPageTransition(path, performance.now());
  commitPageView(path);
}
