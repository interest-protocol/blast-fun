"use client";

import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

import { analyticsUrl } from "./analytics-url";
import { PageVitals } from "./PageVitals";

export function SiteAnalytics() {
  return (
    <>
      <Analytics beforeSend={analyticsUrl} />
      <PageVitals />
      <SpeedInsights beforeSend={analyticsUrl} />
    </>
  );
}
