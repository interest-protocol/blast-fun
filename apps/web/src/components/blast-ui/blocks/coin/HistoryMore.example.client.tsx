"use client";

import { HistoryMore } from "./HistoryMore.tsx";

export function HistoryExample({ loading, ...props }: Readonly<{ label: string; loading?: boolean; retry?: string }>) {
  return <HistoryMore {...props} loading={loading} load={loading ? undefined : () => {}} />;
}
