"use client";

import { SOCIAL_ERROR_MESSAGES } from "@blast/core/web/contracts/errors.ts";
import type { PriceAlert, PriceAlertPut, PriceAlerts } from "@blast/core/web/contracts/price-alerts.ts";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useContext, useMemo } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import type { SocialApiOptions } from "#web/components/social/social-api.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { VIEWER_STALE_MS, unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval, readOnReturn } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { waits, withAlert, withoutAlert, withSeen } from "./price-alert-model.ts";
import { deletePriceAlert, fetchPriceAlerts, markPriceAlertsSeen, putPriceAlert } from "./price-alerts-client.ts";

const ALERTS_POLL_MS = 30_000;

/** The account's price alerts: once on load and on return, then every 30 s while the page is visible and one waits. */
function priceAlertsQuery(getAccessToken: SocialApiOptions["getAccessToken"], accountId: string | null) {
  return queryOptions({
    queryKey: queryKeys.me.priceAlerts(accountId ?? ""),
    queryFn: async ({ signal }) => unwrapApiResult(await fetchPriceAlerts({ getAccessToken, signal })),
    enabled: accountId !== null,
    staleTime: VIEWER_STALE_MS,
    retry: false,
    refetchInterval: (query) => query.state.data?.alerts.some(waits) ? pollInterval(ALERTS_POLL_MS, query) : false,
    refetchOnWindowFocus: readOnReturn,
  });
}

const NO_TOKEN: SocialApiOptions["getAccessToken"] = () => Promise.resolve(null);

function useAlertOwner() {
  const { signedIn, getAccessToken } = useSocialViewer();
  const account = useContext(SocialAccountContext)?.account;
  return { getAccessToken: getAccessToken ?? NO_TOKEN, accountId: signedIn ? account?.account_id ?? null : null };
}

/** The signed-in viewer's alerts, or null until a read answered. A server without them answers none, and the chart then offers none. */
export function usePriceAlerts(): PriceAlerts | null {
  const { getAccessToken, accountId } = useAlertOwner();
  const { data } = useQuery(priceAlertsQuery(getAccessToken, accountId), useAppQueryClient());
  return accountId === null ? null : data ?? null;
}

export type PriceAlertCalls = Readonly<{
  /** Sets the alert under the page's own id, or moves the one that has it. False when the server did not say it stands. */
  save: (alertId: string, put: PriceAlertPut) => Promise<boolean>;
  remove: (alertId: string) => Promise<boolean>;
  /** Tells the server that a page showed these crossings. */
  seen: (shown: readonly PriceAlert[]) => Promise<void>;
  /** Reads the list again. */
  read: () => void;
}>;

/** What a page can do with the viewer's alerts. A refusal is said in a message. */
export function usePriceAlertCalls(): PriceAlertCalls | null {
  const { getAccessToken, accountId } = useAlertOwner();
  const client = useAppQueryClient();
  const toast = useToast();
  return useMemo(() => {
    if (accountId === null) return null;
    const { queryKey } = priceAlertsQuery(getAccessToken, accountId);
    const read = () => { void client.invalidateQueries({ queryKey }); };
    /** A read on its way would bring back the list from before this change. */
    const hold = async (next: (held: PriceAlerts) => PriceAlerts) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, (held) => held && next(held));
    };
    const failed = (title: string, code?: string) => {
      const said = code && code in SOCIAL_ERROR_MESSAGES ? SOCIAL_ERROR_MESSAGES[code as keyof typeof SOCIAL_ERROR_MESSAGES] : null;
      toast(title, { id: "price-alert", sub: said ?? "Try again in a moment.", tone: "error" });
      // The change may stand although its answer never came.
      read();
      return false;
    };
    return {
      read,
      async save(alertId, put) {
        const answer = await putPriceAlert({ getAccessToken }, alertId, put);
        if (answer.status !== "ok") return failed("Couldn’t set the alert", answer.code);
        await hold((held) => withAlert(held, answer.body));
        return true;
      },
      async remove(alertId) {
        const answer = await deletePriceAlert({ getAccessToken }, alertId);
        if (answer.status !== "ok") return failed("Couldn’t remove the alert", answer.code);
        await hold((held) => withoutAlert(held, alertId));
        return true;
      },
      async seen(shown) {
        const answer = await markPriceAlertsSeen({ getAccessToken }, { alerts: shown.map(({ alert_id, set_no }) => ({ alert_id, set_no })) });
        if (answer.status === "ok") await hold((held) => withSeen(held, shown));
      },
    };
  }, [accountId, client, getAccessToken, toast]);
}
