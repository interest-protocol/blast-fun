/** One wallet's page of rows, newest first, and the cursor after it. */
export type StreamPage<T> = Readonly<{ rows: readonly T[]; next: string | null }>;
export type StreamRead<T> = Readonly<{ address: string }> & StreamPage<T>;
/** The wallet to read on, and from where; null reads the first page of every wallet. */
export type StreamCursor = Readonly<{ address: string; before: string }> | null;
type At<T> = (row: T) => number;

function byWallet<T>(pages: readonly (readonly StreamRead<T>[])[]) {
  const wallets = new Map<string, { rows: T[]; next: string | null }>();
  for (const { address, rows, next } of pages.flat()) {
    const held = wallets.get(address);
    // A cursor that answers with itself never ends.
    wallets.set(address, { rows: [...(held?.rows ?? []), ...rows], next: held && held.next === next ? null : next });
  }
  return wallets;
}

/**
 * Where the merged list stops being complete. A wallet with more to read may still hold a row as new
 * as its oldest loaded one, so the wallet whose oldest row is the newest is the one to read next.
 */
export function streamEdge<T>(pages: readonly (readonly StreamRead<T>[])[], at: At<T>) {
  let edge = -Infinity;
  let cursor: StreamCursor = null;
  for (const [address, { rows, next }] of byWallet(pages)) {
    if (!next) continue;
    const oldest = rows.length ? at(rows.at(-1)!) : Infinity;
    if (cursor && oldest <= edge) continue;
    edge = oldest;
    cursor = { address, before: next };
  }
  return { edge, cursor };
}

/**
 * Every wallet's rows as one list, newest first. Rows past the edge wait for the read that could put
 * one above them, so nothing already on screen is ever pushed down.
 */
export function mergedStreams<T>(pages: readonly (readonly StreamRead<T>[])[], at: At<T>): T[] {
  const { edge } = streamEdge(pages, at);
  return [...byWallet(pages).values()].flatMap(({ rows }) => rows).filter(row => at(row) >= edge).sort((a, b) => at(b) - at(a));
}
