// Board rows share a few module loaders. Schedule once per loader, even across
// lanes. Unmounting the last eligible consumer cancels any outstanding work.
const scheduled = new WeakMap<() => unknown, { users: number; cancel: () => void }>();
const warmed = new WeakSet<() => unknown>();

/** `load` may resolve to false when its code did not come: the next one to ask for it then tries again. */
export function idleCode(load: () => unknown) {
  if (warmed.has(load) || typeof window === "undefined") return;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || connection?.effectiveType?.includes("2g")) return;
  let task = scheduled.get(load);
  if (!task) {
    let timer: number | undefined;
    let idle: number | undefined;
    const stop = () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
    const cancel = () => {
      stop();
      document.removeEventListener("visibilitychange", start);
    };
    const run = () => {
      cancel();
      scheduled.delete(load);
      warmed.add(load);
      void Promise.resolve(load()).then((here) => { if (here === false) warmed.delete(load); });
    };
    // A tab behind another one loads nothing. It starts again when it comes to the front.
    const start = () => {
      stop();
      if (document.visibilityState !== "visible") return;
      timer = window.setTimeout(() => {
        if (window.requestIdleCallback) idle = window.requestIdleCallback(run);
        else run();
      }, 400);
    };
    document.addEventListener("visibilitychange", start);
    start();
    task = { users: 0, cancel };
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
