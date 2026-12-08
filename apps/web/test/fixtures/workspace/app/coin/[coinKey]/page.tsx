import { ChartRangeProof } from "../../chart-viewport-proof/proof";
import { parseLiveChartControls } from "#web/components/launchpad/chart/chart-model.ts";

const markets = ["sparse", "liquid", "new", "missing", "graduated"];
export const metadata = { robots: { index: false, follow: false } };

export default async function Page({ params, searchParams }: {
  params: Promise<{ coinKey: string }>;
  searchParams: Promise<Record<string, string>>;
}) {
  const [{ coinKey }, query] = await Promise.all([params, searchParams]);
  const market = markets.includes(coinKey) ? coinKey : "sparse";
  return <ChartRangeProof controls={parseLiveChartControls(query)} market={market} theme={query.theme ?? "dark"} />;
}
