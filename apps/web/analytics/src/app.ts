import { dashboardOrigin } from "./auth.ts";
import { createPublicDashboardHandler } from "./handler.ts";
import { createOverviewReader, publicOverview } from "./overview.ts";

export function createDashboard(environment: NodeJS.ProcessEnv) {
  const readOverview = createOverviewReader(
    environment.ANALYTICS_OVERVIEW_TOKEN ?? "",
  );
  return {
    handler: createPublicDashboardHandler(
      dashboardOrigin(environment),
      async () => publicOverview(await readOverview()),
    ),
  };
}
