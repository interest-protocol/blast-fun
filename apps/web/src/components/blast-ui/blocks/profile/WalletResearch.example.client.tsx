"use client";

import type { ComponentProps } from "react";
import { WalletSummary } from "./WalletResearch.tsx";

export function ExampleWalletSummary(props: Omit<ComponentProps<typeof WalletSummary>, "change" | "retry">) {
  return <WalletSummary {...props} change={() => undefined} retry={() => undefined} />;
}
