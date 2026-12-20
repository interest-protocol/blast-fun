"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { SocialPresaleSummary } from "@blast/core/web/contracts/presales.ts";

import { useCaptureViewerScope, useSocialViewer } from "../SignInGate";
import { SocialAccountContext } from "../use-social-account";
import { signInHref } from "../sign-in-gate";
import type { AccessTokenSource } from "../viewer-state-client";
import { cachedWatchlistCalls } from "./watchlist-cache";
import { WatchlistStore, type ToggleOutcome, type WatchlistCalls, type WatchlistRows, type WatchlistSnapshot } from "./watchlist-store";

/**
 * The watchlist in the page (UI-12, OA-11). `SocialShell` mounts the
 * provider once; a signed-in viewer gets a store (a fresh one for another
 * session or account), a visitor none. Stars read the ids once per viewer; the right
 * column's card reads its rows when it mounts, and again after a star changes.
 */
const WatchlistContext = createContext<WatchlistStore | null>(null);
const NO_TOKEN: AccessTokenSource = () => Promise.resolve(null);
const IDLE: WatchlistSnapshot = { status: "idle", ids: new Set(), rows: null };
const subscribeNothing = () => () => undefined;

export function WatchlistProvider({
  signedIn,
  viewerKey,
  getAccessToken,
  calls,
  children,
}: Readonly<{ signedIn: boolean; viewerKey: string; getAccessToken?: AccessTokenSource; calls?: WatchlistCalls; children: ReactNode }>) {
  const client = useAppQueryClient();
  const captureViewer = useCaptureViewerScope();
  const channelRef = useRef<BroadcastChannel | null>(null);
  const notifySaved = useCallback(() => {
    // A tab closing or a restricted browser must never turn a confirmed write into an error.
    try { channelRef.current?.postMessage("refresh"); } catch { return; }
  }, []);
  const make = () => new WatchlistStore({ getAccessToken: getAccessToken ?? NO_TOKEN }, calls ?? cachedWatchlistCalls(client), captureViewer, notifySaved);
  const [held, setHeld] = useState(() => ({ key: viewerKey, store: make() }));
  // Another viewer: a fresh store, keeping the tree (React's derived-state pattern).
  if (held.key !== viewerKey) setHeld({ key: viewerKey, store: make() });
  useEffect(() => {
    held.store.setOptions({ getAccessToken: getAccessToken ?? NO_TOKEN });
  }, [held.store, getAccessToken]);
  useEffect(() => {
    if (!signedIn || typeof window.BroadcastChannel !== "function") return;
    // No account, coin, or action crosses tabs. Every tab uses its own authenticated read.
    let channel: BroadcastChannel;
    try { channel = new window.BroadcastChannel("blast-watchlist"); } catch { return; }
    channelRef.current = channel;
    channel.onmessage = () => {
      void client.invalidateQueries({ queryKey: queryKeys.me.watchlist.all, refetchType: "none" });
      held.store.refresh();
    };
    return () => {
      channelRef.current = null;
      channel.close();
    };
  }, [client, held.store, signedIn]);
  return <WatchlistContext value={signedIn && held.key === viewerKey ? held.store : null}>{children}</WatchlistContext>;
}

/** The viewer's watchlist snapshot (idle and empty for a visitor). Reading it asks for the ids once. */
export function useWatchlistSnapshot(active = true): WatchlistSnapshot {
  const available = useContext(WatchlistContext);
  const store = active ? available : null;
  const snapshot = useSyncExternalStore(store?.subscribe ?? subscribeNothing, store?.getSnapshot ?? (() => IDLE), () => IDLE);
  useEffect(() => {
    if (snapshot.status === "idle") void store?.loadIds();
  }, [store, snapshot.status]);
  return snapshot;
}

export function useWatchlistRetry() {
  const store = useContext(WatchlistContext);
  return () => store?.loadIds();
}

/** The card's rows: read when the card mounts (null for a visitor). */
export function useWatchlistRows(): Readonly<{ rows: WatchlistRows | null; signedIn: boolean; retry: () => void }> {
  const store = useContext(WatchlistContext);
  const snapshot = useWatchlistSnapshot();
  useEffect(() => {
    if (store) void store.loadRows();
  }, [store]);
  return { rows: store ? snapshot.rows : null, signedIn: store !== null, retry: () => void store?.loadRows() };
}

/** `presale_id` is the star's key: a presale id, or a bonding-curve coin's type. */
type StarTarget = Pick<SocialPresaleSummary, "presale_id" | "name"> & Partial<SocialPresaleSummary>;

/**
 * A presale's star: whether it is on, and the toggle. A visitor's tap opens
 * the sign-in sheet (`/sign-in?next=` without the shell). A refusal puts
 * the star back and says so (OA-13).
 */
export function useWatchStar(presale: StarTarget, removeOnly = false) {
  const store = useContext(WatchlistContext);
  const snapshot = useWatchlistSnapshot();
  const run = useShellActions();
  const viewer = useSocialViewer();
  const waiting = viewer.signingOut || viewer.sessionPending || (store && (snapshot.status === "idle" || snapshot.status === "loading"));
  const account = useContext(SocialAccountContext);
  const accountMissing = viewer.signedIn && !store && !waiting;
  const retry = snapshot.status === "error" || accountMissing;
  const toast = useToast();
  const on = snapshot.ids.has(presale.presale_id);
  const toggle = useCallback(() => {
    if (waiting) return;
    if (accountMissing) {
      if (account) void account.refresh();
      else window.location.reload();
      return;
    }
    if (!store) {
      if (!run("openSignIn")) window.location.assign(signInHref(window.location.pathname));
      return;
    }
    if (retry) {
      void store.loadIds(true);
      return;
    }
    const next = !store.has(presale.presale_id);
    if (removeOnly && next) return;
    void store.toggle(presale, next).then((outcome: ToggleOutcome) => {
      if (outcome === "limit") toast("Coin limit reached", { sub: "Unfollow a coin to add another.", tone: "error" });
      else if (outcome === "failed") toast("Couldn’t update My coins", { sub: "Nothing changed. Try again.", tone: "error" });
      else if (outcome === "on" || outcome === "off") {
        toast(outcome === "on" ? "Added to My coins" : "Removed from My coins", { sub: "Home · Trending · My coins" });
      }
    });
  }, [store, presale, run, retry, toast, waiting, accountMissing, account, removeOnly]);
  return { on, retry, waiting: Boolean(waiting), pending: store?.isPending(presale.presale_id) ?? false, toggle };
}

export type { WatchlistRows, WatchlistSnapshot };
