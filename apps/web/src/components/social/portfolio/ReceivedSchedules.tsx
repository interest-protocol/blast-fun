import { coinDisplayAlias } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { walletVestingSchedulesSchema } from "@blast/core/modules/vesting/responses.ts";
import type { PublicVesting } from "@blast/core/modules/vesting/model.ts";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { displayVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { scheduleState } from "#web/lib/vesting/detail-schedule.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSocialViewer } from "../SignInGate.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { useState } from "react";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { scheduleRows, type ScheduleFilter } from "./received-schedules.ts";
// The row shape lives with the profile rows these mirror; the Claims section wrapper with the portfolio.
import rowStyles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import styles from "#web/components/blast-ui/blocks/profile/Claims.module.css";

const FILTERS = [{ value: "receiving", label: "Receiving" }, { value: "created", label: "Created" }, { value: "history", label: "History" }] as const;
const TITLE = { receiving: "Schedules paying you", created: "Schedules you created", history: "Closed and canceled schedules" };

/** Read the signer's existing schedules only when the portfolio found one. Actions stay on the schedule detail. */
export function ReceivedSchedules({ nowMs, hasSchedule, hidden, scope, titled = true }: Readonly<{ nowMs: number; hasSchedule: boolean; hidden: boolean; scope?: string; /** false inside a Claims section, whose header names it. */ titled?: boolean }>) {
  const [filter, setFilter] = useState<ScheduleFilter>("receiving");
  const read = useWalletSchedules(scope, hasSchedule);
  if (!hasSchedule) return null;
  const schedules = !read.isError && read.data ? scheduleRows(read.data, filter) : undefined;
  return <section aria-labelledby="pf-received" className={styles.claimsPart}>
    {titled ? <h3 className={styles.claimsH} id="pf-received">{TITLE[filter]}</h3> : <h3 className="sr-only" id="pf-received">{TITLE[filter]}</h3>}
    <Seg aria-label="Vesting schedules" items={FILTERS} size="lg" fit value={filter} onValueChange={setFilter} />
    {read.isError ? <ClaimsLoadError compact message={publicErrorMessage(read.error)} retry={() => void read.refetch()} title="Your schedules could not load" /> : null}
    {read.isError || schedules !== undefined ? null : <PendingPanel label="Loading your schedules" />}
    {schedules?.length === 0 ? <EmptyState compact heading={3} icon={<WalletIcon />} title="No matching schedules">Schedules for the active wallet appear here.</EmptyState> : null}
    {read.data?.schedules.length === 200 ? <p>Showing matches from the latest 200 schedules.</p> : null}
    {schedules?.length ? <div className={rowStyles.pfList}>
      {schedules.map((schedule) => <ScheduleRow direction={filter === "history" ? roleOf(schedule, scope) : null} hidden={hidden} key={schedule.schedule_id} nowMs={nowMs} schedule={schedule} />)}
    </div> : null}
  </section>;
}

function roleOf(schedule: PublicVesting, scope?: string) {
  return schedule.beneficiary === scope ? "Beneficiary" : "Creator";
}

function ScheduleRow({ schedule, nowMs, hidden, direction }: Readonly<{ direction: string | null; hidden: boolean; schedule: PublicVesting; nowMs: number }>) {
  const symbol = coinDisplayAlias(schedule.coin_type)?.symbol ?? schedule.coin_symbol ?? "Coin";
  // The same row shape the presale lists use: the mark, one identifier in bold, and
  // the facts on the sub line. The bold symbol already names the coin, so the amount
  // does not repeat it.
  return <div className={rowStyles.posRow} data-list-row={schedule.schedule_id}>
    <Link className={rowStyles.posTop} href={`/vesting/${schedule.schedule_id}`}>
      <CoinMark coin={{ key: schedule.coin_type, coinType: schedule.coin_type, iconUrl: schedule.coin_icon_url }} size={28} />
      <span className={rowStyles.t}>
        <b>{symbol}</b>
        <span className="num">{direction ? direction + " · " : null}{hidden ? HIDDEN_AMOUNT : displayVestingAmount(schedule.total, schedule.coin_decimals)} · {scheduleState(schedule, BigInt(nowMs))}</span>
      </span>
    </Link>
  </div>;
}

export function useWalletSchedules(scope?: string, hasSchedule = true) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  return useQuery({
    queryKey: ["blast", "me", "vesting", scope],
    enabled: !!scope && hasSchedule && viewer.signedIn && !viewer.sessionPending,
    queryFn: async () => {
      const result = await callSocialApi(
        { getAccessToken: viewer.getAccessToken ?? (async () => null) },
        "/api/social/me/vesting",
        { method: "GET" },
        walletVestingSchedulesSchema,
      );
      const body = unwrapApiResult(result);
      if (body.wallet !== scope) throw new Error("Schedule wallet changed");
      return body;
    },
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: 120_000,
  }, client);
}
