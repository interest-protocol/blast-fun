"use client";

import { useState } from "react";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import { useActiveTradeSigner } from "../CoinTradeSignerProvider.tsx";
import { ensureCredential, useRefreshOrders } from "./use-orders.ts";

/** Limits stay private to the wallet until it signs once in this browser. */
export function ShowLimits({ address }: Readonly<{ address: string }>) {
  const signer = useActiveTradeSigner();
  const refresh = useRefreshOrders();
  const [state, set] = useState<"idle" | "busy" | "failed">("idle");
  async function show() {
    set("busy");
    try {
      if (signer?.address !== address) return set("failed");
      await ensureCredential(signer);
      await refresh(address);
      set("idle");
    } catch { set("failed"); }
  }
  return <EmptyState compact role={state === "failed" ? "alert" : "status"} title={state === "failed" ? "Limits couldn’t load" : "Sign once to see your limits"}
    action={<KitButton size="sm" loading={state === "busy"} onClick={() => void show()}>{state === "failed" ? "Try again" : "Show limits"}</KitButton>} />;
}
