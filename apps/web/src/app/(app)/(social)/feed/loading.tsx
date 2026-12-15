import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";

// Stream the shell and its scripts while the server reads the saved tab.
// The page still owns the only seed read and any timeout or retry.
export default function Loading() {
  return <div data-kit=""><SkeletonRows label="Loading Home" /></div>;
}
