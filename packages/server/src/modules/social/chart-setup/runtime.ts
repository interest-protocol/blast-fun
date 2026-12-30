import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { sharedSocialRouteKit } from "../route-kit/shared-runtime.ts";
import { createChartSetupRoutes } from "./route.ts";

export function chartSetupRoutes(): ReturnType<typeof createChartSetupRoutes> {
  return processSingleton("social.chart-setup-routes", () => createChartSetupRoutes({
    kit: sharedSocialRouteKit(),
    database: () => autocommitReader(primaryPool(), "social", { label: "social.chart_setup" }),
  }));
}
