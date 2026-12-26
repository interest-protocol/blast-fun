"use client";

import dynamic from "next/dynamic";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";

export const LaunchTheses = dynamic(() => import("./LaunchTheses.tsx").then((module) => module.LaunchTheses), {
  loading: () => <SkeletonRows count={3} label="Loading theses" />,
});
