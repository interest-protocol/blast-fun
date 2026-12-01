import { createAccessRedeemer } from "./access.ts";
import { createAccountSummaryReader } from "./account-summary.ts";
import { authConfig } from "./auth.ts";
import { createDashboardHandler } from "./handler.ts";
import { createOverviewReader } from "./overview.ts";
import { createSummaryReader } from "./summary.ts";

export function createDashboard(environment: NodeJS.ProcessEnv) {
  const config = authConfig(environment);
  const apiUrl = environment.ANALYTICS_API_URL ?? "";
  const apiToken = environment.ANALYTICS_API_TOKEN ?? "";
  const development = environment.NODE_ENV === "development";
  const loadChain =
    apiUrl || apiToken
      ? createSummaryReader(apiUrl, apiToken, { development })
      : async () => {
          throw new Error("Legacy analytics API unavailable");
        };
  const loadAccounts = createAccountSummaryReader(apiUrl, apiToken, {
    enabled: environment.ANALYTICS_ACCOUNT_REPORTING_ENABLED === "true",
    development,
  });
  const load = () => loadAccounts?.().catch(loadChain) ?? loadChain();
  const readOverview = createOverviewReader(
    environment.ANALYTICS_OVERVIEW_TOKEN ?? "",
  );
  const loadOverview = async () => {
    const [report, accounts] = await Promise.all([
      readOverview(),
      loadAccounts?.().catch(() => null),
    ]);
    return {
      ...report,
      accountActivity: accounts?.accountActivity ?? null,
      accountStale:
        accounts?.accountStale === true || accounts?.deliveryDegraded === true,
    };
  };
  const access = createAccessRedeemer(
    environment.ANALYTICS_ACCESS_DATABASE_URL ?? "",
    environment.ANALYTICS_TEAM_PASSWORD_SHA256,
  );
  return {
    handler: createDashboardHandler(config, load, access.redeem, {
      loadOverview,
    }),
    close: access.close,
  };
}
