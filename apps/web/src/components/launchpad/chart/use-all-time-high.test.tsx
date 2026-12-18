import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { useSharedAllTimeHigh } from "./use-all-time-high.ts";

function Shown() {
  const high = useSharedAllTimeHigh("0x1::a::A");
  return <>{high === undefined ? "waiting" : high ?? "none"}</>;
}

const key = ["coin-all-time-high", "0x1::a::A"];
const shown = (client: QueryClient) => renderToStaticMarkup(<QueryClientProvider client={client}><Shown /></QueryClientProvider>);

test("the header waits for the chart's high, and gives up its place when that read fails", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  assert.equal(shown(client), "waiting");
  await client.fetchQuery({ queryKey: key, queryFn: () => Promise.reject(new Error("down")) }).catch(() => null);
  assert.equal(shown(client), "none");
  client.setQueryData(key, "0.5");
  assert.equal(shown(client), "0.5");
});
