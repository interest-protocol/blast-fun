/**
 * One tab at a time plays the market. Each tab with a coin open and sound on asks for the browser's one
 * lock; the tab the reader used last takes it, and when that tab closes the browser hands it to the next.
 */
const LOCK = "blast-trade-sounds";

export type SoundTurn = Readonly<{
  /** The reader is using this tab: it plays from now on. */
  take: () => void;
  stop: () => void;
}>;

export function soundTurn(onChange: (mine: boolean) => void, locks: LockManager | undefined = globalThis.navigator?.locks): SoundTurn {
  if (!locks) {
    onChange(true);
    return { take: () => undefined, stop: () => onChange(false) };
  }
  let ended = false;
  let mine = false;
  let waiting: AbortController | null = null;
  let release = () => undefined as void;
  const set = (next: boolean) => {
    if (mine === next) return;
    mine = next;
    onChange(next);
  };
  const hold = () => {
    if (ended) return;
    set(true);
    return new Promise<void>((resolve) => { release = resolve; });
  };
  const wait = () => {
    const request = new AbortController();
    waiting = request;
    void locks.request(LOCK, { signal: request.signal }, hold).catch(() => {
      // Given up here, or taken over by the tab the reader moved to: then wait for that one to close.
      if (request.signal.aborted) return;
      set(false);
      if (!ended) wait();
    });
  };
  wait();
  return {
    take: () => {
      if (mine || ended) return;
      waiting?.abort();
      void locks.request(LOCK, { steal: true }, hold).catch(() => {
        set(false);
        if (!ended) wait();
      });
    },
    stop: () => {
      ended = true;
      waiting?.abort();
      set(false);
      release();
    },
  };
}
