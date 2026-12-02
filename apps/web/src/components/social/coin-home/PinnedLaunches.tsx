"use client";

import { useState } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { DiscoveryResponse } from "@blast/core/modules/launchpad-discovery/rows.ts";
import type { FeaturedPresalesRead } from "@blast/core/web/contracts/presales.ts";

import { CspStyles } from "#web/components/presale-pages/csp-style.tsx";
import { eligibleFeatured, shuffleFeaturedBy } from "#web/components/presale-pages/featured-model.ts";
import { FeaturedCarousel } from "#web/components/presale-pages/FeaturedCarousel.tsx";
import { useCommitmentCues } from "#web/components/presale-pages/use-commitment-cues.ts";
import { FeaturedSale } from "#web/components/presale-pages/FeaturedPresales.tsx";
import carousel from "#web/components/presale-pages/FeaturedPresales.module.css";
import styles from "./PinnedLaunches.module.css";
import type { BondingHeroSeed } from "#web/lib/backend-api/bonding.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { stillSeed, useSeededQuery } from "#web/lib/query/seed.ts";

import { bondingCatalogQuery, bondingFeaturedQuery, closestLiveCurve, closestLiveCurveQuery, discoveryTimingPending, pageOf } from "../bonding/bonding-client.ts";
import { FeaturedCurve } from "../bonding/FeaturedCurve.tsx";
import { featuredPresalesQuery } from "../queries.ts";

/** Pins are editorial and change rarely, so Home asks once a minute (the Bonding board asks every 15 s). */
const PIN_POLL_MS = 60_000;

function useClosestLiveCurve(featured: DiscoveryResponse | undefined, featuredPending: boolean, client: QueryClient) {
  // With no pins, reuse the Bonding hero's already ranked live curve and its refresh.
  const heroCurve = featured?.featured === false ? closestLiveCurve(featured) : undefined;
  const ranking = useQuery({
    ...bondingCatalogQuery("bonding", "progress", "", null),
    enabled: !heroCurve,
    refetchInterval: (query) => pollInterval(PIN_POLL_MS, query),
  }, client);
  const rankedCurve = closestLiveCurve(ranking.data);
  const cursor = heroCurve || rankedCurve ? null : pageOf(ranking.data)?.nextCursor ?? null;
  const laterPages = useQuery({
    ...closestLiveCurveQuery(cursor),
    refetchInterval: (query) => pollInterval(PIN_POLL_MS, query),
  }, client);
  if (heroCurve) return { row: heroCurve, answer: featured, pending: featuredPending };
  if (rankedCurve) return { row: rankedCurve, answer: ranking.data, pending: discoveryTimingPending(ranking) };
  return {
    row: closestLiveCurve(laterPages.data),
    answer: laterPages.data,
    pending: discoveryTimingPending(ranking) || (cursor !== null && discoveryTimingPending(laterPages)),
  };
}

/** Either read still shows its server seed (an old shared copy holds those numbers until the live reads). */
function pinsSeeded(presales: Readonly<{ dataUpdatedAt: number }>, seededPresales: unknown, curves: Readonly<{ dataUpdatedAt: number }>,
  seededCurves: Readonly<{ answer: unknown; nowMs?: number }> | null, nowMs: number): true | undefined {
  return stillSeed(presales, seededPresales, nowMs) ?? stillSeed(curves, seededCurves?.answer, seededCurves?.nowMs ?? nowMs);
}

export function PinnedLaunches({ now, nowMs, initialPinSeed, presales: seededPresales = null, curves: seededCurves = null }: Readonly<{
  now: number;
  /** When the server read the seeds. */
  nowMs: number;
  initialPinSeed: string;
  /** The server's reads of the two pin lists, so the bar is in the first paint; null when a read failed (the browser then asks). */
  presales?: FeaturedPresalesRead | null;
  curves?: BondingHeroSeed | null;
}>) {
  const client = useAppQueryClient();
  const presales = useSeededQuery({ ...featuredPresalesQuery(), refetchInterval: (query) => pollInterval(PIN_POLL_MS, query) }, seededPresales, nowMs, client);
  const curves = useSeededQuery({ ...bondingFeaturedQuery(), refetchInterval: (query) => pollInterval(PIN_POLL_MS, query) }, seededCurves?.answer, seededCurves?.nowMs ?? nowMs, client);
  const [seed] = useState(() => initialPinSeed);
  const sales = eligibleFeatured(presales.data?.presales ?? [], now);
  const commitments = useCommitmentCues(sales);
  const pinnedCurves = curves.data?.featured === true ? (pageOf(curves.data)?.rows ?? []) : [];
  const curvesPending = discoveryTimingPending(curves);
  const { row: nearest, answer: closestRead, pending: closestPending } = useClosestLiveCurve(curves.data, curvesPending, client);
  const closestCurve = nearest && !pinnedCurves.some((row) => row.coinType === nearest.coinType) ? nearest : undefined;
  const curveRows = closestCurve ? [...pinnedCurves, closestCurve] : pinnedCurves;
  const slides = shuffleFeaturedBy([
    ...sales.map((sale) => ({ id: `presale:${sale.presale_id}`, sale })),
    ...curveRows.map((row) => ({ id: `curve:${row.launchId}`, row })),
  ], seed, (slide) => slide.id);
  const presalesPending = !presales.data || presales.isError || presales.isStale;
  const seeded = pinsSeeded(presales, seededPresales, curves, seededCurves, nowMs);
  const fundingAsOf = presales.data?.asOfMs;
  const fundingTiming = { pending: presalesPending || fundingAsOf === undefined, asOf: fundingAsOf };
  const waiting = closestPending || presalesPending || curvesPending;
  if (slides.length === 0) return waiting ? <template data-timing-state="pending" /> : null;
  return (
    <section aria-label="Launch highlights" data-seed={seeded} className={`${carousel.catalogFeatured} ${styles.bar}`}>
      <FeaturedCarousel kind="launches">
        {slides.map((slide) => {
          if ("sale" in slide) {
            return <FeaturedSale className={styles.sale} key={slide.id} now={now} sale={slide.sale} commitment={commitments.get(slide.sale.presale_id)} viewer={null} timing={fundingTiming} seeded={seeded} />;
          }
          const { row } = slide;
          const featured = row !== closestCurve;
          const answer = featured ? curves.data : closestRead;
          return (
            <FeaturedCurve
              className={`card ${styles.curve}`}
              featured={featured}
              key={slide.id}
              metrics={answer?.metrics?.[row.launchId]}
              timingPending={featured ? curvesPending : closestPending}
              timingAsOf={answer?.section.provenance?.timestampMs ?? undefined}
              nowMs={now}
              // Only a pin can be in its opening round; the closest curve is live.
              openingRound={curves.data?.openingRounds?.[row.launchId]}
              row={row}
              seed={seededCurves?.details[row.launchId]}
            />
          );
        })}
      </FeaturedCarousel>
      {/* The site's CSP drops server-rendered style attributes: this writes the presale bars' widths after hydration. */}
      <CspStyles />
    </section>
  );
}
