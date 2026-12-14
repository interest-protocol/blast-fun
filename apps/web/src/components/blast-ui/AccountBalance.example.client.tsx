"use client";

import { useState } from "react";
import { AccountBalance } from "./AccountBalance.tsx";

export function BalanceRetry() {
  const [ready, setReady] = useState(false);
  return <AccountBalance hidden={false} portfolio={ready ? { status: "ready", summary: { total_usd: 42, today: null } } : { status: "unavailable" }} onRetry={() => setReady(true)} />;
}
