"use client";

import { useQuery } from "@tanstack/react-query";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { useEffect, useLayoutEffect, useState } from "react";

import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { TransactionDelayDialog } from "#web/components/blast-ui/kit/TransactionDelayDialog.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { accountSwitchSignal } from "./account-selection.ts";
import { settingsQuery } from "./queries.ts";
import type { TokenSource } from "./social-api.ts";
import { installTransactionDelay, transactionDelayEnabled, TRANSACTION_DELAY_SECONDS, type DelayedTransaction } from "./transaction-delay.ts";

export function useTransactionDelay({ accountId, getAccessToken, pending, retryAccount }: Readonly<{
  accountId?: string;
  getAccessToken: TokenSource;
  pending?: boolean;
  retryAccount?: () => void;
}>) {
  const path = usePublicPathname();
  const [request, show] = useState<DelayedTransaction | null>(null);
  const settings = useQuery({ ...settingsQuery(getAccessToken, accountId), enabled: !!accountId, retry: false }, useAppQueryClient());
  const { refetch } = settings;
  const enabled = pending || settings.isError ? undefined
    : !accountId ? false : settings.data && transactionDelayEnabled(settings.data);

  useLayoutEffect(() => installTransactionDelay(enabled, show, () => {
    if (retryAccount) retryAccount();
    else if (accountId) void refetch();
    showToast("Checking transaction settings. Try again.", { tone: "error" });
  }, accountSwitchSignal), [accountId, enabled, path, refetch, retryAccount]);

  return request && <Countdown request={request} />;
}

function Countdown({ request }: Readonly<{ request: DelayedTransaction }>) {
  const [seconds, setSeconds] = useState(TRANSACTION_DELAY_SECONDS);
  // Start only once the cancellation control is on screen.
  useEffect(() => {
    let remaining = TRANSACTION_DELAY_SECONDS;
    const timer = window.setInterval(() => {
      remaining -= 1;
      if (remaining > 0) setSeconds(remaining);
      else {
        window.clearInterval(timer);
        request.proceed();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [request]);
  return <TransactionDelayDialog action={request.action} seconds={seconds} onCancel={request.cancel} />;
}
