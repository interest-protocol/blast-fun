"use client";

import dynamic from "next/dynamic";

// Only legacy and external pools use this chart on the coin route.
export const PoolChart = dynamic(() => import("./PoolChart.tsx").then(module => module.PoolChart));
