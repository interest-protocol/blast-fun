import type { KitExample } from "./catalog/example.ts";
import { SkeletonRows } from "./KitSkeleton.tsx";

const examples: KitExample[] = [
  {
    // A Home list before its first page lands. The bars stand at `.k-row`'s own 56px, so the coins
    // that arrive take exactly these places and nothing under the list moves.
    id: "skeleton-rows",
    title: "A list still reading (desktop)",
    frame: "desktop",
    height: 400,
    render: () => <SkeletonRows label="Loading Trending coins" />,
  },
  {
    // The foot of a phone lane: the next page on its way, as two rows rather than a spinner.
    id: "skeleton-rows-more",
    title: "Next page on its way (phone lane)",
    frame: "phone",
    height: 200,
    render: () => (
      <div className="k-card m list">
        <SkeletonRows count={2} label="Loading more coins" />
      </div>
    ),
  },
];

export default examples;
