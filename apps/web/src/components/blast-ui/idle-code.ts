// What a press will need, fetched before it: a module's code, or Trending's first page.
// Board rows share a few module loaders. Schedule once per loader, even across
// lanes. Unmounting the last eligible consumer cancels any outstanding work.
const scheduled = new WeakMap<() => void, { users: number; cancel: () => void }>();
const warmed = new WeakSet<() => void>();

export function idleCode(load: () => void) {
  if (warmed.has(load) || typeof window === "undefined") return;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || connection?.effectiveType?.includes("2g")) return;
  let task = scheduled.get(load);
  if (!task) {
    const run = () => {
      scheduled.delete(load);
      if (document.visibilityState !== "visible") return;
      warmed.add(load);
      load();
    };
    let idle: number | undefined;
    const timer = window.setTimeout(() => {
      if (window.requestIdleCallback) idle = window.requestIdleCallback(run);
      else run();
    }, 400);
    task = { users: 0, cancel() {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    } };
    scheduled.set(load, task);
  }
  const shared = task;
  shared.users++;
  return () => {
    if (--shared.users === 0 && scheduled.get(load) === shared) {
      scheduled.delete(load);
      shared.cancel();
    }
  };
}
