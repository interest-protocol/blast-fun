"use client";

import type { ComponentProps } from "react";
import { MainAction } from "./MainAction.tsx";

const act = () => {};

/** Catalog only: the action with presses that do nothing, so the server's example list passes it plain values. */
export function ExampleAction({ block, ...props }: Omit<ComponentProps<typeof MainAction>, "block" | "onPress"> & Readonly<{
  block?: Readonly<{ reason: string; tone?: "wrong"; fixes?: boolean }>;
}>) {
  return <MainAction {...props} block={block && { reason: block.reason, tone: block.tone, ...(block.fixes ? { fix: act } : { goTo: act }) }} onPress={act} />;
}
