import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";

/** Stream the shared frame and styles while Home reads the selected board. */
export default function HomeLoading() {
  return <SkeletonRows label="Home" />;
}
