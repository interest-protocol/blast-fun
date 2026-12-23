/**
 * One tab at a time plays the market. Each tab with a coin open and sound on asks for the browser's one
 * lock; the tab the reader used last takes it, and when that tab closes the browser hands it to the next.
 */
const LOCK = "blast-trade-sounds";

export type SoundTurn = Readonly<{
  /** The reader is using this tab: it plays from now on. */
  take: () => void;
  /** The reader left this tab. It keeps its turn, unless this browser cannot tell the tabs apart. */
  leave: () => void;
  stop: () => void;
}>;

export function soundTurn(onChange: (mine: boolean) => void, locks: LockManager | undefined = globalThis.navigator?.locks): SoundTurn {
  let ended = false;
  let mine = false;
  /** No lock to be had: a tab then plays only while it is in view. */
  let alone = !locks;
  let taking = false;
  let inView = false;
  let request: AbortController | null = null;
  let release = () => undefined as void;

  const set = (next: boolean) => {
    if (mine === next) return;
    mine = next;
    onChange(next);
  };
  const ask = (steal: boolean) => {
    const own = new AbortController();
    request = own;
    taking = steal;
    const granted = () => {
      // Asked again or stopped in the meantime: this answer comes too late, so the lock goes straight back.
      if (ended || request !== own) return;
      taking = false;
      set(true);
      return new Promise<void>((resolve) => { release = resolve; });
    };
    const refused = () => {
      if (ended || request !== own) return;
      taking = false;
      const lost = mine;
      set(false);
      // Another tab took over: wait for that one to close. A lock that was never given is not asked for again.
      if (lost) return ask(false);
      alone = true;
      set(inView);
    };
    locks!.request(LOCK, steal ? { steal } : { signal: own.signal }, granted).catch(refused);
  };
  if (!alone) ask(false);

  return {
    take: () => {
      inView = true;
      if (ended || mine || taking) return;
      if (alone) return set(true);
      request?.abort();
      ask(true);
    },
    leave: () => {
      inView = false;
      if (alone) set(false);
    },
    stop: () => {
      if (ended) return;
      ended = true;
      request?.abort();
      set(false);
      release();
    },
  };
}
