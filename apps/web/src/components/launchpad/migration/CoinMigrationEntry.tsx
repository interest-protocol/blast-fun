"use client";

import dynamic from "next/dynamic";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";

// Only a MigrationReady launch needs the migration client and wallet signers.
export const CoinMigration = dynamic(() => import("./CoinMigration.tsx").then(module => module.CoinMigration), {
  loading: () => <SkeletonLine label="Loading migration" />,
});
