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
import { players, sale, sample } from "./example-board.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

test("only visible wallets without callsigns use forward-confirmed SuiNS names", async (t) => {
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
          export const resolveSuiName = async name => {
            if (name === "5.sui") throw Error("offline");
            return "0x"+(name === "3.sui" ? "9" : name[0]).repeat(64);
          };`,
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
  const Observer = globalThis.IntersectionObserver;
  let show: (...ranks: number[]) => void;
  globalThis.IntersectionObserver = class extends Observer {
    constructor(callback: IntersectionObserverCallback) {
      super(callback);
      show = (...ranks) =>
        callback(
          ranks.map(
            (rank) =>
              ({
                isIntersecting: true,
                target: document.querySelector('[data-place="' + rank + '"]')!,
              }) as IntersectionObserverEntry,
          ),
          this,
        );
    }
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    globalThis.IntersectionObserver = Observer;
    mock.deregister();
  });
  const key = (rank: number) => [
    ...queryKeys.suiName(players[rank - 1]!.wallet),
    "confirmed",
  ];
  client.setQueryData(queryKeys.suiName(players[2]!.wallet), "unverified.sui");
  await act(async () =>
    root.render(
      withQueryClient(client, <Leaderboard load={async () => sample} />),
    ),
  );
  const label = (rank: number) =>
    host
      .querySelector('[data-place="' + rank + '"] button')
      ?.getAttribute("aria-label");
  await waitFor(() => label(1), "podium");
  await act(async () => show(1, 2, 3));
  await act(async () => settleQueries(client));
  assert.equal(label(1), "Trades for @mira");
  assert.equal(client.getQueryState(key(1))?.fetchStatus, "idle");
  assert.equal(client.getQueryState(key(1))?.dataUpdatedAt, 0);
  assert.equal(label(2), "Trades for 2.sui");
  assert.equal(label(3), "Trades for 0x3333…3333");
  assert.equal(client.getQueryState(key(4))?.dataUpdatedAt, 0);
  await act(async () => show(4, 5));
  await act(async () => settleQueries(client));
  assert.equal(label(4), "Trades for 4.sui");
  assert.equal(label(5), "Trades for 0x5555…5555");
  assert.equal(client.getQueryState(key(5))?.status, "error");

  const { TradeCard } = await import("./TradeCard.tsx");
  const player = players[3]!;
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
  assert.equal(client.getQueryState(key(4))?.fetchStatus, "paused");
  assert.doesNotMatch(host.textContent!, /4\.sui/);
  assert.match(host.textContent!, /0x4444…4444/);
});
