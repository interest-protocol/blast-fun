import type { KitExample } from "../../kit/catalog/example.ts";
import { EXAMPLE_AVATAR } from "../home/example-avatar.ts";
import { ProfileCover, ProfileCoverEditor } from "./ProfileCover.tsx";

const controls = { canUpload: true, disabled: false, choose: () => {}, remove: () => {} };
const examples: KitExample[] = [
  { id: "profile-custom-cover", title: "Public cover", frame: "both", height: 280, render: () => <ProfileCover url={EXAMPLE_AVATAR} /> },
  { id: "profile-add-cover", title: "No cover", frame: "both", render: () => <ProfileCoverEditor {...controls} url={null} /> },
  { id: "profile-replace-cover", title: "Replace or remove a cover", frame: "both", height: 340, render: () => <ProfileCoverEditor {...controls} url={EXAMPLE_AVATAR} /> },
  { id: "profile-remove-cover", title: "Uploads unavailable", frame: "both", height: 340, render: () => <ProfileCoverEditor {...controls} canUpload={false} url={EXAMPLE_AVATAR} /> },
  { id: "profile-saving-cover", title: "Saving a cover", frame: "both", height: 340, render: () => <ProfileCoverEditor {...controls} disabled url={EXAMPLE_AVATAR} /> },
];
export default examples;
