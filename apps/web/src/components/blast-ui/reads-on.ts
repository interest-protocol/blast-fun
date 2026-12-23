/**
 * Older pages are still unread, so nothing found is not nothing there: a list with no row yet keeps its pending rows
 * while its end reads on. A page that failed stops that, and the end offers it again.
 */
export function readsOn({ hasNextPage, isFetchNextPageError }: Readonly<{ hasNextPage: boolean; isFetchNextPageError: boolean }>) {
  return hasNextPage && !isFetchNextPageError;
}

/** What a retry press does: joins a read that is already out instead of starting it over. */
export function readAgain(query: Readonly<{ refetch: (options: { cancelRefetch: false }) => Promise<unknown> }>) {
  return query.refetch({ cancelRefetch: false });
}
