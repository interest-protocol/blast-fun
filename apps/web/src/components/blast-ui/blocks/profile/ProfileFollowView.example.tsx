import { ProfileFollowView } from "./ProfileFollowView.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "follow-visitor", title: "Sign in to follow", frame: "both", render: () => <ProfileFollowView callsign="kai" signInHref="#signin" following={undefined} /> },
  { id: "follow-ready", title: "Follow", frame: "both", render: () => <ProfileFollowView callsign="kai" signInHref={null} following={false} /> },
  { id: "follow-active", title: "Following", frame: "both", render: () => <ProfileFollowView callsign="kai" signInHref={null} following /> },
  { id: "follow-loading", title: "Checking status", frame: "both", render: () => <ProfileFollowView callsign="kai" signInHref={null} following={undefined} /> },
  { id: "follow-retry", title: "Read failed", frame: "both", render: () => <ProfileFollowView callsign="kai" signInHref={null} following={undefined} readFailed /> },
  { id: "follow-undo", title: "Undo unfollow", frame: "both", render: () => <ProfileFollowView callsign="kai" signInHref={null} following={false} undo /> },
  { id: "follow-failed", title: "Write failed: the button is back as it was, a toast says why", frame: "both", render: () => <ProfileFollowView callsign="kai" signInHref={null} following={false} /> },
];

export default examples;
