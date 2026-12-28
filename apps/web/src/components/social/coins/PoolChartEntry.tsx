"use client";

import { latePart, partFailed } from "#web/components/blast-ui/late-code.tsx";
import dynamic from "next/dynamic";

// Only legacy and external pools use this chart on the coin route.
export const PoolChart = dynamic(() => latePart(() => import("./PoolChart.tsx").then(module => module.PoolChart), partFailed("The chart")));
