"use client";

import { SOCIAL_ERROR_MESSAGES } from "@blast/core/web/contracts/errors.ts";
import type { PriceAlert, PriceAlertPut, PriceAlerts } from "@blast/core/web/contracts/price-alerts.ts";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useContext, useLayoutEffect, useMemo } from "react";

import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import type { ApiResult, SocialApiOptions } from "#web/components/social/social-api.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { PublicError } from "#web/lib/errors.ts";
import { VIEWER_STALE_MS, unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval, readOnReturn, type AnsweredQuery } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { waits, withAlert, withoutAlert, withSeen } from "./price-alert-model.ts";
import { deletePriceAlert, fetchPriceAlerts, markPriceAlertsSeen, putPriceAlert } from "./price-alerts-client.ts";

const ALERTS_POLL_MS = 30_000;
/** A change without an answer by then is said to have failed, and lets the next one go. */
const WRITE_MS = 15_000;

/** What a change of this account's alerts says when it failed. */
const FAILED = "price-alert";

/** The account the page is signed in to, and what ends its requests once it is not: also one that waits for its turn or its token. */
let present: Readonly<{ accountId: string | null; left: AbortController }> = { accountId: null, left: new AbortController() };
function arrive(accountId: string | null) {
  if (present.accountId === accountId) return;
  present.left.abort();
  dismissToast(FAILED);
  present = { accountId, left: new AbortController() };
}

type Visit = Readonly<{ signal: AbortSignal; getAccessToken: SocialApiOptions["getAccessToken"]; mine: () => boolean }>;

/** This account's present visit, for one request: it never goes out, and its answer never counts, once the visit has ended. */
function visit(accountId: string | null, getAccessToken: SocialApiOptions["getAccessToken"]): Visit {
  const { left } = present, here = present.accountId === accountId;
  const mine = () => here && !left.signal.aborted;
  return {
    signal: left.signal, mine,
    getAccessToken: async () => {
      const token = await getAccessToken();
      if (!mine()) throw new Error("Another account is signed in.");
      return token;
    },
  };
}

/** Fails as soon as a signal says so or `ms` have passed, also while the work itself hears neither. `AbortSignal.any` is newer than the oldest browsers we support. */
async function under<T>(signals: readonly AbortSignal[], work: (signal: AbortSignal) => Promise<T>, ms?: number): Promise<T> {
  const over = new AbortController();
  const end = () => over.abort();
  const ended = new Promise<never>((_, reject) => over.signal.addEventListener("abort", () => reject(new Error("Ended before its answer.")), { once: true }));
  if (signals.some(({ aborted }) => aborted)) end();
  for (const signal of signals) signal.addEventListener("abort", end, { once: true });
  const timer = ms === undefined ? undefined : setTimeout(end, ms);
  return Promise.race([ended, Promise.resolve(over.signal).then(work)]).finally(() => {
    clearTimeout(timer);
    for (const signal of signals) signal.removeEventListener("abort", end);
  });
}

/** The last change on its way: each waits for the one before, so the newest is also the last that the server hears. */
let last: Promise<unknown> = Promise.resolve();

function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const turn = last.then(work, work);
  last = turn.catch(() => undefined);
  return turn;
}

/** The server has no alerts, also when it had them a moment ago: the page then offers none. */
const isGone = (error: unknown) => error instanceof PublicError && error.httpStatus === 404;

/** On return: as every polled read does, and also after a failed one, which no poll repeats while no list is there. */
function readAlertsOnReturn(query: AnsweredQuery & Readonly<{ state: Readonly<{ data?: unknown }> }>): boolean {
  const { data, error, errorUpdatedAt } = query.state;
  if (isGone(error)) return false;
  if (data !== undefined) return readOnReturn(query);
  const wait = error instanceof PublicError ? error.retryAfterSeconds ?? 0 : 0;
  return Date.now() - errorUpdatedAt >= Math.max(ALERTS_POLL_MS, wait * 1_000);
}

/** The account's price alerts: once on load and on return, then every 30 s while the page is visible and one waits. */
function priceAlertsQuery(getAccessToken: SocialApiOptions["getAccessToken"], accountId: string | null) {
  return queryOptions({
    queryKey: queryKeys.me.priceAlerts(accountId ?? ""),
    queryFn: async ({ signal }) => {
      const now = visit(accountId, getAccessToken);
      return unwrapApiResult(await under([signal, now.signal], (either) => fetchPriceAlerts({ getAccessToken: now.getAccessToken, signal: either })));
    },
    enabled: accountId !== null,
    staleTime: VIEWER_STALE_MS,
    retry: false,
    // One list for the page: a chart that opens later takes the one that is there.
    refetchOnMount: false,
    refetchInterval: (query) => !isGone(query.state.error) && query.state.data?.alerts.some(waits) ? pollInterval(ALERTS_POLL_MS, query) : false,
    refetchOnWindowFocus: readAlertsOnReturn,
  });
}

const NO_TOKEN: SocialApiOptions["getAccessToken"] = () => Promise.resolve(null);

function useAlertOwner() {
  const { signedIn, getAccessToken } = useSocialViewer();
  const account = useContext(SocialAccountContext)?.account;
  const accountId = signedIn ? account?.account_id ?? null : null;
  // Before any read of the account starts.
  useLayoutEffect(() => arrive(accountId), [accountId]);
  return { accountId, getAccessToken: getAccessToken ?? NO_TOKEN };
}

/** For the page's frame, which is there on every page: the visit ends with the account also where nothing else reads alerts. */
export function useAlertVisit(): string | null {
  const { accountId } = useAlertOwner();
  useLayoutEffect(() => () => arrive(null), []);
  return accountId;
}

/** The signed-in viewer's alerts, or null until a read answered. A server without them answers none, and the chart then offers none. */
export function usePriceAlerts(): PriceAlerts | null {
  const { getAccessToken, accountId } = useAlertOwner();
  const { data, error } = useQuery(priceAlertsQuery(getAccessToken, accountId), useAppQueryClient());
  return accountId === null || isGone(error) ? null : data ?? null;
}

export type PriceAlertCalls = Readonly<{
  /** The account that these change the alerts of. */
  accountId: string;
  /** Sets the alert under the page's own id, or moves the one that has it. False when the server did not say it stands. */
  save: (alertId: string, put: PriceAlertPut) => Promise<boolean>;
  remove: (alertId: string) => Promise<boolean>;
  /** Tells the server that a page showed these crossings. False when it did not hear it. */
  seen: (shown: readonly PriceAlert[]) => Promise<boolean>;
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
      toast(title, { id: FAILED, sub: said ?? "Try again in a moment.", tone: "error" });
      // The change may stand although its answer never came.
      read();
    };
    /** One change, in its turn, for the visit it was asked in. `title`: what is said when it failed, or null for nothing. */
    const change = <T,>(title: string | null, ask: (options: SocialApiOptions) => Promise<ApiResult<T>>, next: (held: PriceAlerts, answer: T) => PriceAlerts) => {
      const now = visit(accountId, getAccessToken);
      return inTurn(async () => {
        if (!now.mine()) return false;
        const answer = await under([now.signal], (signal) => ask({ getAccessToken: now.getAccessToken, signal }), WRITE_MS).catch(() => null);
        if (!now.mine()) return false;
        if (answer?.status !== "ok") {
          if (title) failed(title, answer && "code" in answer ? answer.code : undefined);
          return false;
        }
        await hold((held) => next(held, answer.body));
        return true;
      });
    };
    return {
      accountId, read,
      save: (alertId, put) => change("Couldn’t set the alert", (options) => putPriceAlert(options, alertId, put), withAlert),
      remove: (alertId) => change("Couldn’t remove the alert", (options) => deletePriceAlert(options, alertId), (held) => withoutAlert(held, alertId)),
      seen: (shown) => change(null, (options) => markPriceAlertsSeen(options, { alerts: shown.map(({ alert_id, set_no }) => ({ alert_id, set_no })) }), (held) => withSeen(held, shown)),
    };
  }, [accountId, client, getAccessToken, toast]);
}
