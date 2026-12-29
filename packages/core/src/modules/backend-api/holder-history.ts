/**
 * A coin's linked wallets and its distributions read its whole holder history, which can take
 * seconds the first time: blast-infra ends any read at 6 s. Each step waits a little longer than
 * the one it asks, so a slow answer still arrives and the step that failed is the one that says so.
 */
export const HOLDER_HISTORY_WAIT_MS = Object.freeze({
  /** The backend's read of blast-infra, and how long its replicas wait for each other's read. */
  server: 7_000,
  /** The backend's whole answer to the web app. */
  transport: 7_500,
  /** The web app's relay to the backend. */
  relay: 8_000,
  /** The page. */
  page: 9_000,
});

const HOLDER_HISTORY = /\/coins\/[^/?#]+\/(?:links|distributions)(?:[?#]|$)/;

/** Whether a URL or path names one of the two reads, on blast-infra or on any relay of it. */
export function readsHolderHistory(target: string): boolean {
  return HOLDER_HISTORY.test(target);
}

const PAD_LIST = /\/pads\/coins(?:[?#]|$)/;

/**
 * Whether a read gets the times above. The list of every launchpad's coins does too: giving up on it earlier than
 * blast-infra does loses an answer that was on its way, and the reader's next try starts the same work again.
 */
export function mayReadLong(target: string): boolean {
  return readsHolderHistory(target) || PAD_LIST.test(target);
}
