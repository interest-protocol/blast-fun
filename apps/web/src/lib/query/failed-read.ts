import type { UseQueryResult } from "@tanstack/react-query";

/** The parts of a read that a Retry beside it needs. */
export type FailingRead = Pick<UseQueryResult, "data" | "isError" | "isFetching" | "isFetchedAfterMount"> & Readonly<{ refetch: () => unknown }>;

/** Whether the read failed, the time a retry takes included: the button that asked keeps its place and its focus. */
export function hasFailed({ data, isError, isFetchedAfterMount }: FailingRead): boolean {
  return isError || (data === undefined && isFetchedAfterMount);
}
