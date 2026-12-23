"use client";

import dynamic from "next/dynamic";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";

export const LaunchTheses = dynamic(() => import("./LaunchTheses.tsx").then((module) => module.LaunchTheses), {
  loading: () => <PendingPanel label="Loading theses" />,
});
