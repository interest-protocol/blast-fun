"use client";

import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton";
import { account } from "./example-board.ts";
import { OwnPlaceBar, YouTag } from "./OwnPlace.tsx";

const reader = (rank: number, pnl: string, held = 2) => account(rank, "rocket_otter", pnl, { name: "Rocket Otter", holdings_total: held });
const places = {
  low: { trader: reader(816, "-0.61"), goal: "$0.61 to top 500" },
  leader: { trader: reader(1, "1975.87"), goal: "$644.70 ahead of #2" },
  idle: { trader: reader(480, "0.00", 0), goal: null },
};

export function ExamplePlace({ state }: { state: keyof typeof places | "guest" }) {
  return (
    <OwnPlaceBar
      place={state === "guest" ? null : { callsign: "rocket_otter", clockMs: 0, asOf: null, ...places[state] }}
      guest={state === "guest" && <KitButtonLink href="/sign-in" variant="primary">Sign in</KitButtonLink>}
      hidden={false}
      go={() => {}}
    />
  );
}

export function ExampleYou() {
  return <p>Rocket Otter <YouTag /></p>;
}
