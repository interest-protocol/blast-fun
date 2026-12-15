"use client";

import type { ComponentProps } from "react";
import { HolderResults } from "./HolderResults.tsx";

type Props = Pick<ComponentProps<typeof HolderResults>, "data" | "isError" | "isPending" | "loadingMore" | "moreFailed"> & { canRetry?: boolean };

export function HolderResultsExample({ canRetry, ...props }: Props) {
  return <HolderResults {...props} retry={canRetry ? () => {} : undefined} />;
}
