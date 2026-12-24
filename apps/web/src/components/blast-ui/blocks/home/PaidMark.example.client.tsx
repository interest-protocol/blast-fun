"use client";

import clsx from "clsx";
import { KitDefs } from "../../kit/icons-coin.tsx";
import { PaidPlaces, PaidTrending } from "./PaidMark.tsx";
import { DesktopCoinRow } from "./desktop/DesktopCoinRow.tsx";
import { DesktopLane } from "./desktop/DesktopLane.tsx";
import { NEW_LANE } from "./desktop/example-coins.ts";
import { DesktopTrending } from "./desktop/DesktopTrending.tsx";
import styles from "./desktop/example-home.module.css";
import { BOARD_TRENDING } from "./desktop/example-trending-data.ts";
import { PhoneCoinRow } from "./phone/PhoneCoinRow.tsx";
import { PhoneListCard } from "./phone/PhoneListCard.tsx";
import { BOARD_GRADUATING } from "./phone/example-phone-coins.ts";

// Both frames use the board's Snowball, Glint and Stone Cut. Freeze the sample
// day ahead of the browser clock so only Glint's placement remains active.
const nowMs = Date.UTC(2099, 0, 1);
const noop = () => {};

function placements(keys: readonly string[]) {
  return {
    nowMs,
    sourceRanks: new Map(keys.map((key, index) => [key, index + 1] as const)),
    until: new Map([[keys[1]!, Date.UTC(2099, 0, 2)], [keys[2]!, nowMs]]),
  };
}

const desktop = [BOARD_TRENDING[0]!, BOARD_TRENDING[2]!, BOARD_TRENDING[3]!]
  .map((row, index) => ({ ...row, rank: index + 1, quickBuy: null }));
const phone = [BOARD_GRADUATING[0]!, BOARD_GRADUATING[2]!, BOARD_GRADUATING[1]!];

export function PaidDesktopRows() {
  return <div className={clsx("tr", styles.table)}>
    <KitDefs />
    <PaidTrending {...placements(desktop.map(({ coin }) => coin.key))}>
      <DesktopTrending label="Trending coins, 1 hour" timeframe="1h" other="24h" liquidity={false}
        rows={desktop} sort={null} sortable={new Set()} onSort={noop} onQuickBuy={noop} />
    </PaidTrending>
  </div>;
}

export function PaidPhoneRows() {
  return <PaidTrending {...placements(phone.map((coin) => coin.key))}>
    <div data-phone-home=""><PhoneListCard heading="Trending" view="list" pages={[{
      key: "trending",
      label: "Trending",
      rows: phone.map((coin, index) => <PhoneCoinRow key={coin.key} coin={coin} lane="graduating"
        trending={{ rank: index + 1, blast: true }} quickBuy={null} onQuickBuy={noop} />),
    }]} /></div>
  </PaidTrending>;
}

export function PaidLaunchesColumn() {
  const coins = [NEW_LANE[0]!, { ...NEW_LANE[1]!, verified: true }, NEW_LANE[2]!];
  return <div className={styles.lane} data-desktop-home="">
    <KitDefs />
    <PaidPlaces keys={new Set([coins[1]!.key])}>
      <DesktopLane empty="" filter={{}} lane="new" onFilterChange={noop} title="New">
        {coins.map((coin) => <DesktopCoinRow coin={coin} key={coin.key} lane="new" onQuickBuy={noop} quickBuy={null} />)}
      </DesktopLane>
    </PaidPlaces>
  </div>;
}
