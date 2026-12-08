import { ChartRangeProof } from "./proof";
import { parseLiveChartControls } from "#web/components/launchpad/chart/chart-model.ts";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const query = await searchParams;
  return <ChartRangeProof controls={parseLiveChartControls(query)} market={query.market ?? "sparse"} theme={query.theme ?? "light"} />;
}
