"use client";

import { latePart, partFailed } from "#web/components/blast-ui/late-code.tsx";
import dynamic from "next/dynamic";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";

export const LaunchTheses = dynamic(() => latePart(() => import("./LaunchTheses.tsx").then((module) => module.LaunchTheses), partFailed("Theses")), {
  loading: () => <PendingPanel label="Loading theses" />,
});
