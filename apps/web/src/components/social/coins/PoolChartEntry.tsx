"use client";

import { lazy } from "react";

// Only legacy and external pools use this chart on the coin route.
export const PoolChart = lazy(() => import("./PoolChart.tsx").then(module => ({ default: module.PoolChart })));
