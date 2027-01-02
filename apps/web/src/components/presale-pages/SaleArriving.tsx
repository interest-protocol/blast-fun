"use client";

import { useQuery } from "@tanstack/react-query";
import { notFound, useRouter } from "next/navigation";
import { useEffect } from "react";

import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { useOpenedCoin } from "#web/components/blast-ui/RouteFeedback.tsx";
import { presaleDetailQuery } from "#web/components/social/presale-queries.ts";
import { PublicError } from "#web/lib/errors.ts";
import { isSaleDetail } from "./presales-client";
import { SaleSkeleton } from "./SaleLoading";

/** Our server lists a new presale within seconds. Past this many reads, a minute, something is slow and the page asks less often. */
const QUICK_READS = 30;
/** After three minutes a presale our server still says it does not know is no presale: anyone can write an address. */
const LAST_READ = QUICK_READS + 12;

const unknownSale = (reads: number, error: unknown): boolean => reads >= LAST_READ && error instanceof PublicError && error.httpStatus === 404;

/** The page of a presale its creator just made, until our server has it. Then it becomes that page, at its plain address. */
export function SaleArriving({ presaleId }: Readonly<{ presaleId: string }>) {
  const router = useRouter();
  const coin = useOpenedCoin() ?? undefined;
  const { data, error, errorUpdateCount } = useQuery({
    ...presaleDetailQuery(presaleId),
    retry: false,
    refetchInterval: ({ state }) => {
      if (isSaleDetail(state.data, presaleId) || unknownSale(state.errorUpdateCount, state.error)) return false;
      return state.errorUpdateCount < QUICK_READS ? 2_000 : 10_000;
    },
  });
  const listed = isSaleDetail(data, presaleId);
  useEffect(() => {
    // react-doctor-disable-next-line react-doctor/nextjs-no-client-side-redirect -- `redirect` would blank the page until its next one is there
    if (listed) router.replace(`/presale/${presaleId}`, { scroll: false });
  }, [listed, presaleId, router]);
  if (unknownSale(errorUpdateCount, error)) notFound();
  return <>
    <PageBack header />
    <SaleSkeleton coin={coin} listed={false}
      note={errorUpdateCount < QUICK_READS ? "Live on Sui. Opening its page…" : "Live on Sui. Its page is slow today and opens by itself."} />
  </>;
}
