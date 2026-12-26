"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { refundsBackers } from "@blast/core/modules/presale/presentation.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { DesktopCoin } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { SaleRaise } from "#web/components/blast-ui/blocks/home/sale-raise.ts";
import { PresaleDetails, type SaleFacts } from "#web/components/blast-ui/blocks/home/desktop/PresaleDetails.tsx";
import { isSaleDetail, NO_ACCESS_TOKEN } from "#web/components/presale-pages/presales-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { presaleDetailQuery, presaleViewerQuery } from "../../queries.ts";
import { missesBackers } from "../../bonding/sale-checks.ts";
import { useSocialViewer } from "../../SignInGate.tsx";
import { saleFacts, UNREAD_SALE } from "./sale-facts.ts";
import { useSettled } from "./use-settled.ts";

type Sale = Readonly<{ presaleId: string; presale: SaleRaise; progress: number | null; nowMs: number }>;

/** Asks the read again while it leaves out backers the row counts, once for each count. True until that answers. */
function useAskedAgain(misses: boolean, counted: number, refetch: (options: { cancelRefetch: boolean }) => Promise<unknown>, settled: boolean): boolean {
  const [askedFor, setAskedFor] = useState(0);
  const due = misses && counted > askedFor;
  useEffect(() => {
    if (due && settled) void refetch({ cancelRefetch: false }).then(() => setAskedFor(counted));
  }, [due, settled, counted, refetch]);
  return due;
}

/** The backers the viewer follows, for a signed-in viewer of a sale that has some. */
function useSalePeople(presaleId: string, backed: boolean, settled: boolean) {
  const { signedIn, getAccessToken } = useSocialViewer();
  const asksPeople = signedIn && backed;
  const people = useQuery({
    ...presaleViewerQuery(getAccessToken ?? NO_ACCESS_TOKEN, [presaleId]), enabled: settled && asksPeople, refetchOnWindowFocus: false,
  }, useAppQueryClient());
  return { asksPeople, people };
}

/** The sale's public read and, signed in, the people the viewer follows in it: both the presale page's own, asked once. */
function useSaleFacts({ presaleId, presale, nowMs }: Sale): SaleFacts | null {
  const settled = useSettled();
  const client = useAppQueryClient();
  const sale = useQuery({ ...presaleDetailQuery(presaleId), enabled: settled, refetchOnWindowFocus: false }, client);
  const { asksPeople, people } = useSalePeople(presaleId, presale.backers > 0, settled);
  // The page may open on these reads, so they keep its retries. The preview stops waiting at the first failure.
  const unanswered = (read: typeof sale | typeof people) => read.failureCount > 0 || read.isPaused;
  const detail = isSaleDetail(sale.data, presaleId) ? sale.data : null;
  const misses = detail !== null && missesBackers(detail, presale.backers);
  const askingAgain = useAskedAgain(misses, presale.backers, sale.refetch, settled) && !unanswered(sale);
  if (!detail) return unanswered(sale) || sale.isSuccess ? UNREAD_SALE : null;
  // With nobody listed yet this is a first read. With a list, its figures stay until the next one lands.
  if (askingAgain && detail.backers.top.length === 0) return null;
  const facts = saleFacts(detail, people.data?.presales[presaleId] ?? null, nowMs, askingAgain ? undefined : presale.backers);
  // Who comes first is known only with both reads, and lines that swap places a moment later read as new backers.
  return asksPeople && people.isPending && !unanswered(people) ? { ...facts, backers: null } : facts;
}

function OpenSale(props: Sale) {
  return <PresaleDetails presale={props.presale} progress={props.progress} facts={useSaleFacts(props)} />;
}

/** Mount only in the open preview: a pointer passing over the row asks for nothing. A sale that pays everyone back launches nothing to judge. */
export function PreviewSale({ coin: { presale, progress }, row, nowMs }: Readonly<{ coin: DesktopCoin; row: AppHomeCoin; nowMs: number }>) {
  if (!presale || !row.sale) return null;
  const { end_ms, raised: raised_atoms, raise_target: target_atoms } = row.sale;
  const refunds = refundsBackers({ phase: row.lifecycle, end_ms, raised_atoms, target_atoms }, nowMs);
  if (!row.presale_id || refunds) return <PresaleDetails presale={presale} progress={progress} />;
  return <OpenSale presaleId={row.presale_id} presale={presale} progress={progress} nowMs={nowMs} />;
}
