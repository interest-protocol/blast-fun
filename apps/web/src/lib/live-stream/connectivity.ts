/**
 * Whether this browser can reach us. Chrome can report `navigator.onLine` false while the network works, for example
 * after the computer restarts, and says nothing more until that changes. An answer of our own proves it wrong until
 * the next `offline`, or until a request of ours can no longer get through.
 */
let answered = false;
const listeners = new Set<() => void>();
const tell = () => { for (const listener of [...listeners]) if (listeners.has(listener)) listener(); };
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
  /**
   * Call as a request to our own site starts, and the returned function as it ends: whether an answer came, whatever it
   * said, or null when that is not known (cancelled, too slow). An answer to a request from before the last `offline`
   * proves nothing.
   */
  asking(): (reached: boolean | null) => void {
    let since = true;
    const offline = () => { since = false; };
    window.addEventListener("offline", offline);
    return (reached) => {
      window.removeEventListener("offline", offline);
      if (reached === false && answered) lost();
      if (!reached || !since || browserConnectivity.online()) return;
      answered = true;
      watch();
      tell();
    };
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
