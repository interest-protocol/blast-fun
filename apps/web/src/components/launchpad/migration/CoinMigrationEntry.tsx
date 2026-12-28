"use client";

import { latePart, partFailed } from "#web/components/blast-ui/late-code.tsx";
import dynamic from "next/dynamic";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";

// Only a MigrationReady launch needs the migration client and wallet signers.
export const CoinMigration = dynamic(() => latePart(() => import("./CoinMigration.tsx").then(module => module.CoinMigration), partFailed("Migration")), {
  loading: () => <SkeletonLine label="Loading migration" />,
});
