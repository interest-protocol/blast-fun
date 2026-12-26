"use client";

import { useContext, useEffect, useRef } from "react";
import { HISTORY_API, HISTORY_LIKES_WITH_ARTWORK, historySchema, likesSchema, savedSchema, type Visit, type HistoryAction } from "@blast/core/web/contracts/history.ts";
import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import { SocialAccountContext } from "../use-social-account.ts";
import { callSocialApi, type TokenSource } from "../social-api.ts";
import { historyKey, parseRecents, updateRecents, type RecentCoin } from "../recent-coins/recent-coins.ts";
import { coinPageAnswer } from "../coin-home/home-client.ts";
import { guestRecords, historyQuote, updateHistory, visitPrice } from "./history.ts";

const GUEST = "blast.history.v1/guest";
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
    if (user.owner === "guest") {
      const current = guestRecords(readBrowserStorage("local", GUEST));
      return writeBrowserStorage("local", GUEST, JSON.stringify(updateHistory(current, change, Date.now())));
    }
    const result = await callSocialApi(user, HISTORY_API, { method: "POST", body: { owner: user.owner, change } }, savedSchema);
    return result.status === "ok";
  });
  const synced = write.then(async ok => {
    const change = await action;
    if (ok && change.action !== "visit") {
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

// Guest history predates server-side filtering. Re-read inside the same queue
// as visits and clears, so a late market answer cannot restore an older list.
export function pruneGuestVisits(excluded: ReadonlySet<string>) {
  pending = pending.then(() => {
    const current = guestRecords(readBrowserStorage("local", GUEST));
    const kept = current.filter(({ visit }) => visit.kind !== "coin" || !excluded.has(visit.presaleId ?? visit.key));
    if (kept.length !== current.length) writeBrowserStorage("local", GUEST, JSON.stringify(kept));
  });
  return pending;
}

export async function readVisits(user: Owner, signal: AbortSignal) {
  await pending;
  if (user.owner === "guest") return guestRecords(readBrowserStorage("local", GUEST));
  const result = await callSocialApi({ ...user, signal }, HISTORY_API, { method: "GET" }, historySchema);
  if (result.status !== "ok" || result.body.owner !== user.owner) throw new Error("History unavailable");
  return result.body.records;
}

export async function readLikes(user: Owner, signal: AbortSignal) {
  if (user.owner === "guest") return [];
  const result = await callSocialApi({ ...user, signal }, HISTORY_LIKES_WITH_ARTWORK, { method: "GET" }, likesSchema);
  if (result.status !== "ok" || result.body.owner !== user.owner) throw new Error("Likes unavailable");
  return result.body.likes;
}

type Target = Exclude<Visit, { kind: "coin" }> | RecentCoin;
async function capture(client: ReturnType<typeof useAppQueryClient>, target: Target, priced: boolean): Promise<HistoryAction> {
  if ("kind" in target) return { action: "visit", visit: target };
  const { coinType: key, presaleId, symbol } = target;
  // Share the coin page's request. A failed read still counts as a visit.
  const page = priced ? await coinPageAnswer(client, { coinType: key, presaleId }) : null;
  const row = page?.coins.find(coin => coinKey(coin.coin_type) === key && coin.presale_id === presaleId);
  const quote = page && row ? historyQuote(row, undefined, page.as_of.timestamp_ms, Date.now()) : null;
  return { action: "visit", visit: { kind: "coin", key, symbol, presaleId, price: quote && visitPrice(quote.price) } };
}

/** A raise has no price yet (`priced` false): its visit is saved without a read. */
export function useRecordVisit(target: Target | null, priced = true) {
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
      const change = capture(client, target, priced);
      void saveHistory(user, change).then(ok => {
        if (ok) void client.invalidateQueries({ queryKey: queryKeys.me.history(user.owner) });
      }).catch(() => undefined);
    };
    record();
    document.addEventListener("visibilitychange", record);
    return () => document.removeEventListener("visibilitychange", record);
  }, [client, user, target, priced]);
}
