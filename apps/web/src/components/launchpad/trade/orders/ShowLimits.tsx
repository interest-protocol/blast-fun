"use client";

import { useState } from "react";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import { useActiveTradeSigner } from "../CoinTradeSignerProvider.tsx";
import styles from "./orders.module.css";
import { ensureCredential, useRefreshOrders } from "./use-orders.ts";

/** Limits stay private to the wallet until it signs once in this browser. */
export function ShowLimits({ address, line = false }: Readonly<{ address: string; /** One line at the head of a list that has other rows. */ line?: boolean }>) {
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
  const role = state === "failed" ? "alert" : "status";
  const title = state === "failed" ? "Limits couldn’t load" : "Sign once to see your limits";
  const action = <KitButton size="sm" loading={state === "busy"} onClick={() => void show()}>{state === "failed" ? "Try again" : "Show limits"}</KitButton>;
  if (line) return <div className={styles.line} role={role}>{title}{action}</div>;
  return <EmptyState compact role={role} title={title} action={action} />;
}
