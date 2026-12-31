"use client";

import { useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type RefCallback } from "react";
import { isSuiAddressInput } from "@blast/core/lib/sui/ids.ts";
import { HOLDER_HISTORY_WAIT_MS } from "@blast/core/modules/backend-api/holder-history.ts";
import { readCoinDistributions } from "@blast/core/modules/launchpad-contract/distributions.ts";
import { readCoinLinks, type CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import type { RoutedRead } from "@blast/core/modules/launchpad-contract/read.ts";
import type { V1Answer } from "@blast/core/modules/launchpad-contract/v1.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import type { LinksRead } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { dayKey, isDayMap, keptDays, pastDays, type DayRange, type MapDays } from "#web/components/blast-ui/blocks/coin/map-days.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { useServingClock } from "#web/components/social/prices/day-open.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { newestAnswer } from "#web/lib/newest-answer.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { resolveDefaultSuiName } from "#web/lib/sui-address-input.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/**
 * A coin's possibly linked holders for its page. One read (`/api/launchpad/market/coins/<coin>/links`,
 * cached a minute on the CDN and the origin) serves the Checks row, the Holders map and any map
 * button. An open map asks every two minutes. The card's row and the verdict beside Buy only keep the answer from getting
 * too old to say "None found". A hidden tab asks for nothing. The blocks that show it are in
 * `blast-ui/blocks/coin/LinkedWallets.tsx`.
 */

const LINKS_MS = 60_000;
const MAP_POLL_MS = 2 * 60_000;
/** What only shows the verdict asks this often. */
const VERDICT_POLL_MS = 4 * 60_000;
/**
 * Wallets can link up at any time, so a count this old no longer says that none did. It outlasts the longest poll
 * (4.8 minutes) of an answer that two caches held for two minutes.
 */
export const LINKS_SERVE_MS = 7 * 60_000;
/** Names change rarely; the holders list and wallet switcher share this cache. */
const NAME_MS = 300_000;
/** At most this many SuiNS lookups per map: the four coloured groups' wallets, then the dev. */
const NAMED_MAX = 16;

function historyDependencies(expected: ExpectedDeployment | null): ReturnType<typeof browserMarketDependencies> {
  return { ...browserMarketDependencies(expected), timeoutMs: HOLDER_HISTORY_WAIT_MS.page };
}

/** The creator in the holders' canonical form (`0x` and 64 lowercase hex digits), so the DEV tag matches. */
function canonicalAddress(value: string | null): string | null {
  return value && isSuiAddressInput(value) ? `0x${value.slice(2).toLowerCase().padStart(64, "0")}` : null;
}

/** The wallets the map names: members of the four largest groups (the coloured ones), then the dev if it is mapped. */
function namedWallets(links: CoinLinks | null | undefined, dev: string | null): string[] {
  if (!links) return [];
  const groups = [...links.clusters].sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : a.id - b.id)).slice(0, 4);
  const wallets = groups.flatMap((cluster) => cluster.members).slice(0, NAMED_MAX);
  return dev && !wallets.includes(dev) && links.holders.some((holder) => holder.address === dev) ? [...wallets.slice(0, NAMED_MAX - 1), dev] : wallets;
}

/**
 * SuiNS names (on-chain only) for the wallets the map names, looked up only while the map is shown
 * (`enabled`), at most `NAMED_MAX` per coin. Unlinked wallets show their rank and short address.
 */
function useLinkedNames(addresses: readonly string[], enabled: boolean): ReadonlyMap<string, string> {
  const names = useQueries({ queries: addresses.map((address) => ({
    enabled,
    queryKey: queryKeys.suiName(address),
    queryFn: () => resolveDefaultSuiName(address),
    staleTime: NAME_MS,
    gcTime: NAME_MS,
    refetchOnWindowFocus: false,
    retry: false,
  })) }, useAppQueryClient());
  return new Map(addresses.flatMap((address, at) => {
    const name = names[at]?.data;
    return name ? [[address, name] as const] : [];
  }));
}

/** The links, or null when the engine has no such coin (404: a presale coin with no Blast launch, or a launch not indexed yet, so it keeps polling). Anything else is a failure to retry. */
export function coveredLinks(answer: RoutedRead<V1Answer<CoinLinks>>): CoinLinks | null {
  if (answer.status !== "unavailable") {
    if (answer.data.kind === "answer") return answer.data.value;
    if (answer.data.httpStatus === 404 && answer.data.error.code === "not_found") return null;
  }
  throw new Error("Linked holders unavailable");
}

/**
 * The newest count, by `newestAnswer`. An engine that is behind says nothing about now. `failed`: the last refresh
 * failed, which only a count that replaces the held one makes good, so until then this one fails too.
 */
export function newerLinks(answer: RoutedRead<V1Answer<CoinLinks>>, held: CoinLinks | null, failed = false): CoinLinks | null {
  const behind = answer.status === "stale" && answer.data.kind === "answer";
  const links = newestAnswer(held, behind ? null : coveredLinks(answer), (count) => count.checkpoint);
  if (held ? failed && links === held : behind) throw new Error("Linked holders are behind");
  return links;
}

/**
 * The past days of an open map, chosen by its reader. A day is over, so it is read once and never polled; the
 * live read goes on, so now is there at once on the way back.
 */
function useMapDays(coinType: string, expected: ExpectedDeployment | null, live: CoinLinks | null, shown: boolean): MapDays | undefined {
  const [choice, setChoice] = useState<Readonly<{ coin: string; day: number }> | null>(null);
  const day = choice?.coin === coinType ? choice.day : null;
  // Each live answer can come from another engine: a day the slider offered stays while the coin does.
  const [offered, offer] = useState<Readonly<{ coin: string; range: DayRange }> | null>(null);
  const before = offered?.coin === coinType ? offered.range : null;
  const range = keptDays(before, live && pastDays(live));
  if (range && range !== before) offer({ coin: coinType, range });
  const dependencies = useMemo(() => historyDependencies(expected), [expected]);
  const read = useQuery({
    enabled: shown && day !== null,
    queryKey: ["blast", "public", "past-coin-links", expected?.network ?? null, coinType, day] as const,
    queryFn: async () => {
      const links = day === null ? null : coveredLinks(await readCoinLinks(coinType, dependencies, dayKey(day)));
      if (!links || day === null || !isDayMap(links, day)) throw new Error("Past map unavailable");
      return links;
    },
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    // The day before stays, dimmed, until the next one lands.
    placeholderData: previous => previous?.coin === coinType ? previous : undefined,
  }, useAppQueryClient());
  if (!range) return undefined;
  return {
    ...range, day, choose: next => setChoice(next === null ? null : { coin: coinType, day: next }),
    // Offline, the read waits: the day before must not stand in for this one meanwhile.
    links: day === null || read.isPaused ? null : read.data ?? null,
    pending: day !== null && read.isFetching, failed: read.isPaused || (read.isError && !read.isFetching), retry: () => void read.refetch(),
  };
}

/** Offline, the first read waits for a connection. It counts as failed, or its skeletons would never end. */
function firstRead(read: Pick<UseQueryResult, "isPending" | "isPaused" | "isFetching" | "isError">, enabled: boolean) {
  const offline = read.isPending && read.isPaused;
  return { pending: read.isPending && !offline && (enabled || read.isFetching), failed: read.isError || offline };
}

export function useCoinLinks(coinType: string, expected: ExpectedDeployment | null, enabled: boolean, creator: string | null = null, mapShown = false): LinksRead {
  const dependencies = useMemo(() => historyDependencies(expected), [expected]);
  const queryKey = ["blast", "public", "coin-links", expected?.network ?? null, coinType] as const;
  const read = useQuery({
    enabled,
    queryKey,
    queryFn: async ({ client }) => {
      const answer = await readCoinLinks(coinType, dependencies);
      const state = client.getQueryState<CoinLinks | null>(queryKey);
      return newerLinks(answer, state?.data ?? null, state?.status === "error");
    },
    staleTime: LINKS_MS,
    retry: false,
    refetchInterval: (query) => (enabled ? pollInterval(mapShown ? MAP_POLL_MS : VERDICT_POLL_MS, query) : false),
  }, useAppQueryClient());
  // By the time the wallets were counted, not when the answer came: a cache or a lagging engine can hand over an old count.
  const countedAt = read.data ? Math.min(read.data.timestampMs, read.dataUpdatedAt) : null;
  const now = useServingClock(countedAt !== null);
  const expired = countedAt !== null && now !== null && now - countedAt > LINKS_SERVE_MS;
  // Only an open map needs the independent distribution sample. Never use it to grade ownership.
  const sample = useQuery({
    enabled: mapShown && Boolean(coinType),
    queryKey: ["blast", "public", "coin-distributions", expected?.network ?? null, coinType] as const,
    queryFn: async () => {
      const result = await readCoinDistributions(coinType, dependencies);
      if (result.status !== "unavailable") {
        if (result.data.kind === "answer") return result.data.value;
        if (result.data.httpStatus === 404 && result.data.error.code === "not_found") return null;
      }
      throw new Error("Distribution history unavailable");
    },
    staleTime: LINKS_MS,
    retry: false,
    refetchInterval: query => mapShown && coinType ? pollInterval(MAP_POLL_MS, query) : false,
  }, useAppQueryClient());
  // Named even while the map is out of sight, so leaving its tab never rebuilds it and loses what was open.
  const distributions = coinType ? {
    coin: coinType, active: mapShown, snapshot: sample.data ?? null, failed: sample.isError, pending: sample.isPending,
    retry: () => void sample.refetch(),
  } : undefined;
  const dev = canonicalAddress(creator);
  const days = useMapDays(coinType, expected, read.data ?? null, mapShown);
  const mapped = days?.links ?? read.data;
  const named = useMemo(() => namedWallets(mapped, dev), [mapped, dev]);
  const names = useLinkedNames(named, mapShown);
  return { mainnet: expected?.network === "mainnet", distributions, links: read.data ?? null, days, names, dev, updatedAt: read.dataUpdatedAt || null, ...firstRead(read, enabled), retrying: read.isPending && read.isFetched, uncovered: read.data === null, expired, retry: () => void read.refetch() };
}

/**
 * Whether the element given to the returned ref is on screen; reads wait for it. A callback ref, not
 * a ref object: the row mounts after the hook (the panel draws nothing until its figures load), and
 * an effect keyed on a ref object never sees that later element.
 */
export function useInView<Element extends HTMLElement>(): [RefCallback<Element>, boolean] {
  const [element, setElement] = useState<Element | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, visible];
}
