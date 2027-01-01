import type { QueryClient } from "@tanstack/react-query";
import type { AccessTokenSource } from "./social-fetch.ts";

/**
 * Who reads this page, for a read that many components share and the server answers by who asks (`loadTradeDetails`).
 * A page without a session of its own is a visitor's.
 */
let source: AccessTokenSource | undefined, known = Promise.resolve(), settle: (() => void) | undefined;
/** `refused`: it is the same reader, whose session the server no longer takes. */
type Forget = (client: QueryClient, refused: boolean) => void;
const onChange = new Set<Forget>();
let last: string | null | undefined, page: QueryClient | undefined, refused = false, turn = 0;

/** Which reader this is: another number once they change or the server refuses them. An answer asked for under an older one is not kept. */
export const readerTurn = () => turn;

/**
 * `identity`: one account's own, null for a visitor. Undefined is not known: what the last reader was told goes at once,
 * and what depends on who it is waits.
 */
export function setPageReader(client: QueryClient, identity: string | null | undefined, getAccessToken?: AccessTokenSource): void {
  source = getAccessToken;
  page = client;
  if (identity === undefined) {
    if (!settle) known = new Promise(resolve => { settle = resolve; });
  } else {
    settle?.();
    settle = undefined;
  }
  if (last !== identity) turn++;
  const changed = last !== undefined && last !== identity;
  last = identity;
  if (!changed) return;
  refused = false;
  for (const tell of onChange) tell(client, false);
}

/** Whether the server took the reader's session with its last answer. One that it refuses ends what that reader was told, once: a read that merely fails does not. */
export function readerAnswered(taken: boolean): void {
  const ended = !taken && !refused;
  refused = !taken;
  if (!ended) return;
  turn++;
  if (page) for (const tell of onChange) tell(page, true);
}

/** Runs `forget` when another reader, or nobody, takes this one's place, or their session is refused. Returns how to stop. */
export function whenReaderChanges(forget: Forget): () => void {
  onChange.add(forget);
  return () => { onChange.delete(forget); };
}

/** The reader's own token source, once it is known who they are. Ends with `signal`. */
export async function pageReader(signal: AbortSignal): Promise<AccessTokenSource> {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const end = () => reject(signal.reason as Error);
    signal.addEventListener("abort", end, { once: true });
    void known.then(() => { signal.removeEventListener("abort", end); resolve(); });
  });
  const from = source;
  return async () => from ? from() : null;
}
