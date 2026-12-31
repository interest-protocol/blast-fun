/**
 * Whether this browser can reach us. Chrome can report `navigator.onLine` false while the network works, for example
 * after the computer restarts, and says nothing more until that changes. An answer of our own proves it wrong until
 * the next `offline`.
 */
let answered = false;
const listeners = new Set<() => void>();
const tell = () => { for (const listener of [...listeners]) listener(); };
const lost = () => {
  answered = false;
  tell();
  unwatch();
};
/** Adding the same listener again changes nothing. */
const watch = () => {
  window.addEventListener("online", tell);
  window.addEventListener("offline", lost);
};
const unwatch = () => {
  if (listeners.size || answered) return;
  window.removeEventListener("online", tell);
  window.removeEventListener("offline", lost);
};

export const browserConnectivity = {
  online: () => window.navigator.onLine !== false || answered,
  /** A request to our own site was answered, whatever it said. */
  answered(): void {
    if (browserConnectivity.online()) return;
    answered = true;
    watch();
    tell();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    watch();
    return () => {
      listeners.delete(listener);
      unwatch();
    };
  },
};
