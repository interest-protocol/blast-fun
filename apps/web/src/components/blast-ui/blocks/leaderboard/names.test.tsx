import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import {
  installTestDom,
  waitFor,
} from "../../../../../test/fixtures/social/test-dom.ts";
import {
  createTestQueryClient,
  settleQueries,
  withQueryClient,
} from "#web/lib/query/test-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { onlineManager } from "@tanstack/react-query";
import { board, players, sale } from "./example-board.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

test("the account board names accounts without SuiNS lookups; trade cards confirm names forward", async (t) => {
  const mock = registerHooks({
    resolve(specifier, context, next) {
      if (
        context.parentURL?.endsWith("/leaderboard/names.ts") &&
        specifier.includes("sui-address-input")
      ) {
        return {
          shortCircuit: true,
          url: `data:text/javascript,
          export const resolveDefaultSuiName = async wallet => wallet[2]+".sui";
          export const resolveSuiName = async name => "0x"+name[0].repeat(64);`,
        };
      }
      // Resolve the block's extensionless web aliases as local modules under Node.
      if (
        specifier.startsWith("#web/") &&
        context.parentURL?.includes("/blocks/leaderboard/")
      )
        return next("../../../../" + specifier.slice(5), context);
      return next(specifier, context);
    },
  });
  const { Leaderboard } = await import("./Leaderboard.tsx");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    mock.deregister();
  });
  await act(async () =>
    root.render(
      withQueryClient(client, <Leaderboard load={async () => board} />),
    ),
  );
  const label = (key: string) =>
    host
      .querySelector('[data-stat="' + key + '"] button')
      ?.getAttribute("aria-label");
  await waitFor(() => label("c:mira"), "podium");
  await act(async () => settleQueries(client));
  assert.equal(label("c:mira"), "Trades for Mira");
  assert.equal(
    label("c:long_leaderboard_nm"),
    "Trades for @long_leaderboard_nm",
  );
  assert.equal(label("c:solstice"), "Trades for Solstice Capital");
  assert.equal(client.getQueryCache().getAll().length, 0);

  const { TradeCard } = await import("./TradeCard.tsx");
  const player = players[3]!;
  const key = [...queryKeys.suiName(player.wallet), "confirmed"];
  onlineManager.setOnline(false);
  t.after(() => onlineManager.setOnline(true));
  await act(async () =>
    root.render(
      withQueryClient(
        client,
        <TradeCard
          p={player}
          t={{ ...sale, wallet: player.wallet, callsign: null }}
        />,
      ),
    ),
  );
  assert.equal(client.getQueryState(key)?.fetchStatus, "paused");
  assert.doesNotMatch(host.textContent!, /4\.sui/);
  assert.match(host.textContent!, /0x4444…4444/);
});
