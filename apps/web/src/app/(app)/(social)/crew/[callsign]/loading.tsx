import { ProfileLoading } from "#web/app/(app)/(social)/crew/_profile/ProfileLoading.tsx";
import { ProfileRouteLoading } from "#web/app/(app)/(social)/crew/_profile/ConnectionsRoute.tsx";

export default function Loading() {
  return <ProfileRouteLoading><ProfileLoading /></ProfileRouteLoading>;
}
