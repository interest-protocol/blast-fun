import clsx from "clsx";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import "#web/components/ui-libraries/library-csp.css";
import "#web/components/blast-ui/blast-ui.css";
import "#web/components/blast-ui/kit/kit.css";
import { bricolage, geist, geistMono } from "#web/components/blast-ui/fonts.ts";
import { catalogExamples } from "#web/components/blast-ui/kit/catalog/registry.gen.ts";
import { VestingCharts } from "#web/app/(app)/vesting/VestingCharts.tsx";
import { LibraryProviders } from "#web/components/ui-libraries/LibraryProviders.tsx";
import { QueryProvider } from "#web/lib/query/provider.tsx";
import { MotionModeBoot } from "./MotionModeBoot.dev.tsx";
import { webConfig } from "#web/lib/server-config.ts";

import { screenExamples } from "../../screens/screens.dev.tsx";

import styles from "./frame.module.css";

export const metadata: Metadata = { title: "UI catalog frame", robots: { index: false, follow: false } };

type Props = Readonly<{
  params: Promise<{ id: string }>;
  searchParams: Promise<{ theme?: string | string[] }>;
}>;

/**
 * One catalog example alone on the board's page background, at the iframe's
 * width, for the catalog index and the board comparison. The theme comes from
 * `?theme=light|dark` only, in the palette a first visitor gets with it: BlastUiRoot's stored-preference boot is left out,
 * so nothing rewrites `data-theme` after the server renders it. The motion mode
 * is the device's saved one, as in the app, so a check can turn motion off.
 */
export default async function CatalogFrame({ params, searchParams }: Props) {
  // Read per request, so a build never bakes the production decision in.
  await connection();
  if (!webConfig().catalog) notFound();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const example = catalogExamples.find((entry) => entry.id === id) ?? screenExamples.find((entry) => entry.id === id);
  if (!example) notFound();
  const theme = query.theme === "light" ? "light" : "dark";
  const nonce = (await headers()).get("x-nonce");

  return (
    <div
      className={clsx(geist.variable, geistMono.variable, bricolage.variable, styles.frame)}
      data-blast-ui=""
      data-applied-palette={theme === "light" ? "sui-coins" : "blast"}
      data-theme={theme}
      data-theme-setting={theme}
      data-catalog-frame=""
    >
      <MotionModeBoot />
      <LibraryProviders nonce={nonce}>
        <QueryProvider>
          <div data-example={example.id} data-kit="">
            {example.source.path.includes("blocks/vesting/") ? <VestingCharts>{example.render()}</VestingCharts> : example.render()}
          </div>
        </QueryProvider>
      </LibraryProviders>
    </div>
  );
}
