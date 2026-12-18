"use client";

import type { ComponentProps } from "react";

import { TelegramPanel } from "./TelegramPanel.tsx";

/** The Telegram panel with owner recovery offered; the recovery handler needs a client tree. */
export function TelegramRecoveryExample(props: Omit<ComponentProps<typeof TelegramPanel>, "onRecover">) {
  return <TelegramPanel {...props} onRecover={() => {}} />;
}
