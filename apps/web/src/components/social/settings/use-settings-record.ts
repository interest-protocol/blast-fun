"use client";

import type { QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { soundSavePending } from "#web/components/blast-feel/index.ts";
import { setDevicePref } from "#web/components/blast-ui/device-prefs.ts";
import type { TokenSource } from "#web/components/social/social-api.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import type { SocialSettingsResponse } from "@blast/core/web/contracts/settings.ts";
import { settingsQuery, settingsSoundReadMark } from "../queries";
import { adoptAccountSettings } from "./use-account-settings-sync";

export type SettingsRecord =
  | Readonly<{ accountId: string; status: "ready"; settings: SocialSettingsResponse }>
  | Readonly<{ accountId: string; status: "error"; message?: string }>;

export function useSettingsRecord(client: QueryClient, accountId: string | null, getAccessToken: TokenSource | undefined) {
  const [loaded, setLoaded] = useState<SettingsRecord | null>(null);
  const [generation, setGeneration] = useState(0);
  const tokens = useRef(getAccessToken);
  useEffect(() => {
    tokens.current = getAccessToken;
  }, [getAccessToken]);

  const hasTokenSource = getAccessToken !== undefined;
  useEffect(() => {
    const source = tokens.current;
    if (!accountId || !source) return;
    const controller = new AbortController();
    const query = settingsQuery(source, accountId);
    const cachedAt = client.getQueryState(query.queryKey)?.dataUpdatedAt;
    // Reuse a fresh or in-flight menu read for display. A stale record can stay visible while it refreshes.
    void client.fetchQuery(query).then(
      () => {
        if (controller.signal.aborted) return;
        const settings = client.getQueryData(query.queryKey);
        if (!settings) return;
        setLoaded({ accountId, status: "ready", settings });
        // The first read's mark guards the whole visit, so a change made during it still wins after a recheck.
        const mark = settingsSoundReadMark(settings);
        // A record cached before this visit may predate a sound choice made on another device: it is
        // shown, but its sound is not copied here (the session's own sync did that). A read with no
        // account sound may predate such a choice too, even one that finished after this screen
        // joined it: read again before this device's choice is saved.
        const fromCache = cachedAt !== undefined && client.getQueryState(query.queryKey)?.dataUpdatedAt === cachedAt;
        const recheck = settings.sound === null && soundSavePending()
          ? client.fetchQuery({ ...query, staleTime: 0 }).then(() => true, () => false)
          : Promise.resolve(!fromCache);
        void recheck.then((fresh) => {
          if (controller.signal.aborted) return;
          // Use the current cache value if a save completed just after this read.
          const latest = client.getQueryData(query.queryKey) ?? settings;
          if (latest !== settings) setLoaded({ accountId, status: "ready", settings: latest });
          // Without a fresh read, keep the explorer but hand over no sound.
          adoptAccountSettings(latest, fresh ? mark : undefined, source);
        });
      },
      (error: unknown) => {
        if (controller.signal.aborted || client.getQueryData(query.queryKey)) return;
        setLoaded({ accountId, status: "error", message: publicErrorMessage(error, "Your settings could not load. Try again.") });
      },
    );
    return () => controller.abort();
  }, [accountId, client, generation, hasTokenSource]);

  const cached = accountId && getAccessToken
    ? client.getQueryData<SocialSettingsResponse>(queryKeys.me.settings(accountId))
    : undefined;
  const current: SettingsRecord | null = cached && accountId
    ? { accountId, status: "ready", settings: cached }
    : hasTokenSource && loaded?.accountId === accountId ? loaded : null;
  const setStored = useCallback(
    (settings: SocialSettingsResponse) => {
      if (!accountId) return;
      const key = queryKeys.me.settings(accountId);
      // A GET started before this save cannot replace its response.
      void client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData(key, settings);
      setLoaded({ accountId, status: "ready", settings });
      setDevicePref("explorer", settings.explorer);
    },
    [accountId, client],
  );
  const retry = () => setGeneration((value) => value + 1);
  return { current, setStored, retry, tokens };
}
