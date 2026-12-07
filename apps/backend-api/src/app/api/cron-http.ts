import type { CleanupReport } from "@blast/core/modules/mission-control/maintenance/contracts.ts";
import { CronHttpApi } from "../../data/api/cron/CronHttpApi.ts";
import { cronHandlers } from "../../features/cron/handlers.ts";
import { apiRouter } from "./routing-request.ts";

export function createCronHttp(cleanup: () => Promise<CleanupReport>) {
  return apiRouter(CronHttpApi, cronHandlers(cleanup));
}
