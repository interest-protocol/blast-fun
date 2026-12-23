"use client";

import { MoreButton, MoreRows } from "./MoreRows.tsx";

/** The end of a paged list: more to read, a page on its way, a page that failed, and the press alone. */
export function MoreRowsExample() {
  const page = { data: { pages: [] }, isFetching: false, isFetchingNextPage: false, isFetchNextPageError: false, fetchNextPage: async () => ({ isError: false }) };
  return <>
    <MoreRows query={page} />
    <MoreRows query={{ ...page, isFetching: true, isFetchingNextPage: true }} />
    <MoreRows query={{ ...page, isFetchNextPageError: true }} />
    <MoreButton onMore={() => {}} />
  </>;
}
