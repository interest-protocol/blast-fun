"use client";

import type { ComponentProps } from "react";

import { AgentSignView } from "./AgentSignView.tsx";

type Props = ComponentProps<typeof AgentSignView>;

/** A review step whose read failed, with a Try again that does nothing; the retry needs a client tree. */
export function AgentSignRetryExample({ reason, ...props }: Omit<Props, "step"> & Readonly<{ reason: string }>) {
  return <AgentSignView {...props} step={{ phase: "review", reason, retry: () => {} }} />;
}
