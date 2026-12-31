"use client";

import type { ComponentProps } from "react";
import { MainAction } from "./MainAction.tsx";

const act = () => {};

type MainActionExampleProps = Omit<ComponentProps<typeof MainAction>, "block" | "onPress"> & Readonly<{
  reason?: string;
  tone?: "wrong";
  /** What a press on the reason does. */
  press?: "goTo" | "fix";
}>;

/** Catalog only: the button with presses that do nothing. */
export function MainActionExample({ reason, tone, press = "goTo", ...props }: MainActionExampleProps) {
  return <MainAction block={reason ? { reason, tone, [press]: act } : undefined} onPress={act} {...props} />;
}
