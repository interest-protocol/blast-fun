"use client";

import type { ComponentProps } from "react";
import { HoldersPanelExample } from "./HoldersTape.example.client.tsx";
import { HolderResults } from "./HolderResults.tsx";

type Props = Pick<ComponentProps<typeof HolderResults>, "data" | "isError" | "isPending" | "rankLimit" | "loadingMore" | "moreFailed"> & { canRetry?: boolean };

export function HolderResultsExample({ canRetry, ...props }: Props) {
  return <HoldersPanelExample><HolderResults {...props} retry={canRetry ? () => {} : undefined} /></HoldersPanelExample>;
}
