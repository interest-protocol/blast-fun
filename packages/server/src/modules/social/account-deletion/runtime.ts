import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { sharedSocialRouteKit } from "../route-kit/shared-runtime.ts";
import { createAccountDeletionRoutes } from "./route.ts";

export function accountDeletionRoutes(): ReturnType<typeof createAccountDeletionRoutes> {
  return processSingleton("social.account-deletion-routes", () => createAccountDeletionRoutes({
    kit: sharedSocialRouteKit(),
    database: () => autocommitReader(primaryPool(), "social", { label: "social.deletion" }),
  }));
}
