"use client";

import { useState } from "react";
import { TraderPanel } from "./TraderResults.tsx";

export function RetryTraders() {
  const [retried, retry] = useState(false);
  return <TraderPanel pending={false} fetching={false} message="Traders couldn’t load" retry={() => retry(true)}
    data={retried ? { through_ms: 0, buyers_today: null, public_traders: [] } : null} />;
}
