import type { QueryClient } from "@tanstack/react-query";
import type { AccessTokenSource } from "./social-fetch.ts";

/**
 * Who reads this page, for a read that many components share and the server answers by who asks (`loadTradeDetails`).
 * A page without a session of its own is a visitor's.
 */
let source: AccessTokenSource | undefined, known = Promise.resolve(), settle: (() => void) | undefined;
const onChange = new Set<(client: QueryClient) => void>();
let last: string | null | undefined;

/** `identity`: null is a visitor, undefined is not known yet, and then what depends on it waits. */
export function setPageReader(client: QueryClient, identity: string | null | undefined, getAccessToken?: AccessTokenSource): void {
  source = getAccessToken;
  if (identity === undefined) {
    if (!settle) known = new Promise(resolve => { settle = resolve; });
    return;
  }
  settle?.();
  settle = undefined;
  const changed = last !== undefined && last !== identity;
  last = identity;
  if (changed) for (const tell of onChange) tell(client);
}

/** Runs `forget` when another reader, or nobody, takes this one's place, until what it returns is called. */
export const whenReaderChanges = (forget: (client: QueryClient) => void) => { onChange.add(forget); return () => { onChange.delete(forget); }; };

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
