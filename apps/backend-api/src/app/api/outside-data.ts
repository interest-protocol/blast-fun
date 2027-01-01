import {
  OUTSIDE_DATA_MS,
  OUTSIDE_X_MS,
  type createOutsideData,
} from "@blast/server/modules/social/outside-data/outside-data.ts";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

/** Keeps what Home and Trending show from other services ready. Every process does it for its own pages. */
export function keepOutsideDataReady(
  data: Pick<ReturnType<typeof createOutsideData>, "keepReady" | "keepFollowersReady">,
) {
  // Apart, so a slow X pass never holds up the prices.
  return Effect.all([
    Effect.promise(() => data.keepReady()).pipe(
      // From start to start: a slow source doesn't make the next prices late.
      Effect.repeat(Schedule.fixed(OUTSIDE_DATA_MS)),
      Effect.forkScoped,
    ),
    Effect.promise((signal) => data.keepFollowersReady(signal)).pipe(
      Effect.repeat(Schedule.spaced(OUTSIDE_X_MS)),
      Effect.forkScoped,
    ),
  ]).pipe(Effect.asVoid);
}
