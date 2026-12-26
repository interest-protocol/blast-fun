"use client";

import { useState, type ComponentProps } from "react";
import { HoldersPanelExample } from "./HoldersTape.example.client.tsx";
import { HolderResults } from "./HolderResults.tsx";

type Props = Pick<ComponentProps<typeof HolderResults>, "data" | "launched" | "dev" | "launcher" | "isError" | "isPending" | "rankLimit" | "loadingMore" | "moreFailed" | "changed" | "spans"> & { canRetry?: boolean; wallets?: boolean };

export function HolderResultsExample({ canRetry, wallets, ...props }: Props) {
  const [accounts, setAccounts] = useState(false);
  return <HoldersPanelExample><HolderResults more={wallets && !props.changed ? () => {} : undefined} mode={wallets ? { accounts, setAccounts, count: "279", accountCount: "183" } : undefined} {...props} retry={canRetry ? () => {} : undefined} /></HoldersPanelExample>;
}
