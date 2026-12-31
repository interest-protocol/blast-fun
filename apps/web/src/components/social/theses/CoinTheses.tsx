"use client";

import { useEffect, useState, type ReactNode } from "react";

import { FilterChoices, FilterRow, FilterRule } from "#web/components/blast-ui/blocks/coin/FilterRow.tsx";
import { Chip } from "#web/components/blast-ui/kit/Chip.tsx";
import type { ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { hasFailed, type FailingRead } from "#web/lib/query/failed-read.ts";

import { useSocialViewer } from "../SignInGate.tsx";
import { useDevProfile } from "../bonding/use-dev-profile.ts";
import { LiveTheses } from "./LiveTheses.tsx";
import { ThesesUnavailable, type OlderPlace } from "./ThesisPages.tsx";
import { ThesisWriter } from "./ThesisWriter.tsx";
import { stillIn } from "./thesis-view.ts";
import { useHeldTheses, useThesisFeed, type ThesesRead, type ThesisOrder } from "./use-theses.ts";
import styles from "./theses.module.css";

const ORDERS: readonly Readonly<{ value: ThesisOrder; label: string }>[] = [{ value: "top", label: "Top" }, { value: "new", label: "Newest" }];
const FOLLOWING = { value: "following", label: "Following" } as const;

/**
 * A trading coin's theses: which ones, the box, what people wrote on the coin, then the older theses, written on
 * trades. When the list can't be read the older ones stand alone; with none of those either, it says so beside Retry.
 * An older one says neither who follows whom nor what its author still has, so a filter leaves them out.
 */
export function TradingCoinTheses({ coinType, symbol, dev = null, hasOlder, older }: Readonly<{
  coinType: string;
  symbol: string;
  /** The coin's dev wallet: what the person behind it writes says so. */
  dev?: string | null;
  /** There are older theses, or there may be. */
  hasOlder: boolean;
  /** The older theses as the whole tab, or under the box; `after` theses, only their own rows show. */
  older: (under?: OlderPlace) => ReactNode;
}>) {
  const { signedIn } = useSocialViewer();
  const { order, pick, read, theses: listed, late } = useOrderedTheses(coinType, signedIn);
  const { theses, shown, observe, unread, holding, setHolding } = useStillHolding(listed, read);
  const author = useDevProfile(dev);
  if (!theses && order === "top") {
    return hasOlder && hasFailed(read) ? older() : <Unread read={read} />;
  }
  const filtered = holding || order === "following";
  // Nothing to choose from: the box and one line say it all.
  const none = theses?.length === 0 && !filtered && !late;
  return <>
    {!none && <ThesesFilter order={order} onOrder={pick} following={signedIn} holding={holding} onHolding={setHolding} />}
    <ThesisWriter coinType={coinType} symbol={symbol} />
    {!none && (shown ? <LiveTheses devCallsign={author?.callsign} read={read} theses={shown} observe={observe} empty={emptyWords(order, symbol, holding)} /> : <Unread read={unread} />)}
    {theses && !filtered && <div className={none ? undefined : styles.after}>{older({ after: !none })}</div>}
  </>;
}

/**
 * The theses in the chosen order. Signed out there is nobody to follow, so the top ones stand in. An older server's Top
 * goes back 30 days, so an empty one says nothing about older theses: Newest is asked, and shown until the reader picks.
 */
function useOrderedTheses(coin: string, signedIn: boolean) {
  const [chosen, pick] = useState<ThesisOrder | null>(null);
  const picked = chosen === "following" && !signedIn ? null : chosen, order = picked ?? "top";
  const main = useThesisFeed(order, { coin });
  const bare = order === "top" && main.theses?.length === 0;
  const newest = useThesisFeed("new", { coin }, bare);
  const late = bare && !!newest.theses?.length;
  if (late && picked === null) return { read: newest.read, theses: newest.theses, order: "new" as const, pick, late };
  return { read: main.read, theses: bare && newest.read.isPending ? undefined : main.theses, order, pick, late };
}

/**
 * The list with what its authors still have, and whether only those who still hold are `shown`: undefined until `unread`
 * is read, because nobody is said to have sold before it is known.
 */
function useStillHolding(listed: readonly ThesisCard[] | undefined, list: ThesesRead) {
  const [holding, setHolding] = useState(false);
  const { theses, read, observe, listOld, known } = useHeldTheses(listed, list.data?.readAtMs, true, holding);
  const { isFetching, isError, refetch } = list;
  // A list the reader took further is not read again by itself, and an older server's word on who holds is as old as it.
  const readAgain = holding && listOld && !isFetching && !isError;
  useEffect(() => { if (readAgain) void refetch(); }, [readAgain, refetch]);
  const unread = listOld || !theses ? list : read;
  const still = holding ? theses?.filter(stillIn) : theses;
  const shown = holding && !known && theses?.length && !still?.length ? undefined : still;
  return { theses, shown, observe, unread, holding, setHolding };
}

/** No list yet: it is on its way, or could not be read. */
function Unread({ read }: Readonly<{ read: FailingRead }>) {
  return hasFailed(read) ? <ThesesUnavailable read={read} /> : <PendingPanel label="Loading theses" />;
}

/** Whose theses and in which order, then only those whose author still holds. `following`: the viewer is signed in, so there can be people they follow. */
function ThesesFilter({ order, onOrder, following, holding, onHolding }: Readonly<{
  order: ThesisOrder; onOrder: (order: ThesisOrder) => void; following: boolean; holding: boolean; onHolding: (holding: boolean) => void;
}>) {
  return <FilterRow label="Filter theses" narrow={usePhoneLayout()}>
    <FilterChoices label="Order" options={following ? [...ORDERS, FOLLOWING] : ORDERS} value={order} onPick={onOrder} />
    <FilterRule />
    <Chip pressed={holding} onClick={() => onHolding(!holding)}>Still holding</Chip>
  </FilterRow>;
}

const emptyWords = (order: ThesisOrder, symbol: string, holding: boolean) =>
  order === "following" ? `No theses on $${symbol} from people you follow` : holding ? "No author here still holds" : "No theses in the last 30 days";
