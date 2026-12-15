"use client";

import dynamic from "next/dynamic";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";

export const CoinTheses = dynamic(() => import("./CoinTheses.tsx").then(module => module.CoinTheses), {
  loading: () => <SkeletonLine label="Loading theses" />,
});
