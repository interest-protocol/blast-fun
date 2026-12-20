"use client";

import { useContext, useEffect, useRef } from "react";
import { HISTORY_API, historySchema, likesSchema, savedSchema, type Visit, type HistoryAction } from "@blast/core/web/contracts/history.ts";
import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import { SocialAccountContext } from "../use-social-account.ts";
import { callSocialApi, type TokenSource } from "../social-api.ts";
import { historyKey, parseRecents, updateRecents, type RecentCoin } from "../recent-coins/recent-coins.ts";
import { coinsByIdsQuery } from "../coin-home/home-client.ts";
import { guestRecords, historyQuote, updateHistory } from "./history.ts";
import { deviceLikes, syncHistory } from "./device.ts";

const deviceKey = (owner: string) => "blast.history.v1/" + owner;
const noToken = async () => null;
type Owner = { owner: string; scope: string; getAccessToken: TokenSource };
export function useHistoryOwner() {
  const account = useContext(SocialAccountContext);
  const viewer = useSocialViewer();
  const scope = !viewer.sessionPending && !viewer.signingOut && historyKey(account);
  if (!scope) return null;
  const owner = account?.status === "ready" ? account.account?.account_id : "guest";
  if (!owner || (owner === "guest") === viewer.signedIn) return null;
  return { owner, scope, getAccessToken: viewer.getAccessToken ?? noToken };
}

// Preserve navigation order even if the first coin's quote arrives last.
// Reads and clears wait for earlier visits from this tab.
let pending = Promise.resolve();
export function saveHistory(user: Owner, action: Promise<HistoryAction>) {
  const write = pending.then(async () => {
    const change = await action;
    if (user.owner === "guest" || !syncHistory) {
      const current = guestRecords(readBrowserStorage("local", deviceKey(user.owner)));
      return writeBrowserStorage("local", deviceKey(user.owner), JSON.stringify(updateHistory(current, change, Date.now())));
    }
    const result = await callSocialApi(user, HISTORY_API, { method: "POST", body: { owner: user.owner, change } }, savedSchema);
    return result.status === "ok";
  });
  const synced = write.then(async ok => {
    const change = await action;
    if (ok && change.action !== "visit") {
      // A rollout reversal must not restore visits removed during sync.
      if (syncHistory && user.owner !== "guest") {
        const key = deviceKey(user.owner);
        const local = guestRecords(readBrowserStorage("local", key));
        if (local.length) writeBrowserStorage("local", key, JSON.stringify(updateHistory(local, change, Date.now())));
      }
      const rail = parseRecents(readBrowserStorage("local", user.scope));
      const next = change.action === "clear" ? { coins: [], pin: null }
        : updateRecents(rail, { kind: "remove", type: change.key });
      writeBrowserStorage("local", user.scope, JSON.stringify(next));
    }
    return ok;
  });
  pending = synced.then(() => undefined, () => undefined);
  return synced;
}

export async function readVisits(user: Owner, signal: AbortSignal) {
  await pending;
  if (user.owner === "guest" || !syncHistory) return guestRecords(readBrowserStorage("local", deviceKey(user.owner)));
  const result = await callSocialApi({ ...user, signal }, HISTORY_API, { method: "GET" }, historySchema);
  if (result.status !== "ok" || result.body.owner !== user.owner) throw new Error("History unavailable");
  return result.body.records;
}

export async function readLikes(user: Owner, signal: AbortSignal) {
  if (user.owner === "guest") return [];
  if (!syncHistory) return deviceLikes(user.owner, user.getAccessToken, signal);
  const result = await callSocialApi({ ...user, signal }, HISTORY_API + "/likes", { method: "GET" }, likesSchema);
  if (result.status !== "ok" || result.body.owner !== user.owner) throw new Error("Likes unavailable");
  return result.body.likes;
}

type Target = Exclude<Visit, { kind: "coin" }> | RecentCoin;
async function capture(client: ReturnType<typeof useAppQueryClient>, target: Target): Promise<HistoryAction> {
  if ("kind" in target) return { action: "visit", visit: target };
  const { coinType: key, presaleId, symbol } = target;
  // Share the coin header's request. A failed read still counts as a visit.
  const page = await client.fetchQuery({ ...coinsByIdsQuery([presaleId ?? key], "24h", undefined, "row"), retry: false }).catch(() => null);
  const row = page?.coins.find(coin => coinKey(coin.coin_type) === key && coin.presale_id === presaleId);
  const price = page && row ? historyQuote(row, undefined, page.as_of.timestamp_ms, Date.now())?.price ?? null : null;
  return { action: "visit", visit: { kind: "coin", key, symbol, presaleId, price } };
}

export function useRecordVisit(target: Target | null) {
  const user = useHistoryOwner();
  const client = useAppQueryClient();
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!user || !target) return;
    const id = user.owner + "/" + ("kind" in target ? target.key : target.coinType);
    if (seen.current === id) return;
    const record = () => {
      if (document.hidden || seen.current === id) return;
      seen.current = id;
      const change = capture(client, target);
      void saveHistory(user, change).then(ok => {
        if (ok) void client.invalidateQueries({ queryKey: queryKeys.me.history(user.owner) });
      }).catch(() => undefined);
    };
    record();
    document.addEventListener("visibilitychange", record);
    return () => document.removeEventListener("visibilitychange", record);
  }, [client, user, target]);
}
