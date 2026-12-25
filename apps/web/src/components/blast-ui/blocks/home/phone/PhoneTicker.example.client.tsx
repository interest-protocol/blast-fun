"use client";

import { PhoneTicker } from "./PhoneTicker.tsx";

/** Catalog only: the failed Top 10, whose button does nothing. */
export const FailedTicker = () => <PhoneTicker buy={null} onRetry={() => {}} />;
