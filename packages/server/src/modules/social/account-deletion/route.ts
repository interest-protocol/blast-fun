import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { ACCOUNT_DELETION_PATH, accountDeletionRequestSchema } from "@blast/core/modules/social/contracts/account-deletion.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { readSocialJsonWithSchema, type SocialRequestContext, type SocialRouteKit } from "../route-kit/route.ts";
import { deletionBody, deletionOf, requestDeletion, stopDeletion, waitingFor } from "./store.ts";

/** A wallet session closes its account by unlinking its last wallet, so these are for Privy sign-ins only. */
function privyDid(context: SocialRequestContext): string {
  if (context.caller?.kind !== "privy") throw new SocialRouteError("unauthorized");
  return context.caller.did;
}

/**
 * The person's own deletion (contract in `contracts/account-deletion.ts`). Starting and stopping can both be repeated.
 * The erasure itself is the social worker's (`account-deletion/step.ts`, migration 0241).
 */
export function createAccountDeletionRoutes(dependencies: Readonly<{ kit: SocialRouteKit; database: () => ReadableDatabase }>) {
  const { kit, database } = dependencies;
  const spec = (method: string) =>
    ({ name: `${method} ${ACCOUNT_DELETION_PATH}`, auth: "account", account: "resolve", bucket: "social_account_update", cache: "private" }) as const;
  const answer = async (context: SocialRequestContext, did: string) => {
    const deletion = await deletionOf(database(), did);
    const waiting = deletion || !context.account ? null : await waitingFor(database(), context.account.account_id);
    return context.json(deletionBody(deletion, waiting));
  };

  return Object.freeze({
    read: kit.route({ ...spec("GET"), bucket: "social_read" }, (context) => answer(context, privyDid(context))),
    start: kit.route(spec("POST"), async (context) => {
      const did = privyDid(context);
      await readSocialJsonWithSchema(context.request, accountDeletionRequestSchema);
      const { account } = context;
      if (account) {
        await context.transaction((social) => requestDeletion(social, account.account_id), { label: "social.deletion_start" });
      } else if (!(await deletionOf(database(), did))) {
        throw new SocialRouteError("account_required");
      }
      return answer(context, did);
    }),
    stop: kit.route(spec("DELETE"), async (context) => {
      const did = privyDid(context);
      const { account } = context;
      if (account) {
        await context.transaction((social) => social.write("social_account_deletion_waits", "DELETE FROM social_account_deletion_waits WHERE account_id = $1", [account.account_id]), { label: "social.deletion_stop" });
      }
      const deletion = await deletionOf(database(), did);
      if (deletion && !deletion.erased) {
        await context.transaction((social) => stopDeletion(social, deletion.accountId), { label: "social.deletion_stop" });
      }
      // `erased` when the week ended first.
      return answer(context, did);
    }),
  });
}
