"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { useOpenedCoin } from "#web/components/blast-ui/RouteFeedback.tsx";
import { presaleDetailQuery } from "#web/components/social/queries.ts";
import { isSaleDetail } from "./presales-client";
import { SaleSkeleton } from "./SaleLoading";

/** Our server lists a new presale within seconds. Past this many reads something is slow, and the page asks less often. */
const QUICK_READS = 30;

/** The page of a presale its creator just made, until our server has it. Then it becomes that page, at its plain address. */
export function SaleArriving({ presaleId }: Readonly<{ presaleId: string }>) {
  const router = useRouter();
  const coin = useOpenedCoin() ?? undefined;
  const { data, errorUpdateCount } = useQuery({
    ...presaleDetailQuery(presaleId),
    retry: false,
    refetchInterval: ({ state }) => isSaleDetail(state.data, presaleId) ? false : state.errorUpdateCount < QUICK_READS ? 2_000 : 10_000,
  });
  const listed = isSaleDetail(data, presaleId);
  useEffect(() => {
    if (listed) router.replace(`/presale/${presaleId}`, { scroll: false });
  }, [listed, presaleId, router]);
  return <>
    <PageBack header />
    <SaleSkeleton coin={coin} listed={false}
      note={errorUpdateCount < QUICK_READS ? "Live on Sui. Opening its page…" : "Live on Sui. Its page is slow today and opens by itself."} />
  </>;
}
