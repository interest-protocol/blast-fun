import type { KitExample } from "../../kit/catalog/example.ts";
import { EXAMPLE_AVATAR } from "../home/example-avatar.ts";
import { ProfileCover } from "./ProfileCover.tsx";
import { ProfileCoverEditorExample } from "./ProfileCover.example.client.tsx";

const examples: KitExample[] = [
  { id: "profile-custom-cover", title: "Public cover", frame: "both", height: 280, render: () => <ProfileCover url={EXAMPLE_AVATAR} /> },
  { id: "profile-add-cover", title: "No cover", frame: "both", render: () => <ProfileCoverEditorExample url={null} /> },
  { id: "profile-replace-cover", title: "Replace or remove a cover", frame: "both", height: 340, render: () => <ProfileCoverEditorExample url={EXAMPLE_AVATAR} /> },
  { id: "profile-remove-cover", title: "Uploads unavailable", frame: "both", height: 340, render: () => <ProfileCoverEditorExample canUpload={false} url={EXAMPLE_AVATAR} /> },
  { id: "profile-saving-cover", title: "Saving a cover", frame: "both", height: 340, render: () => <ProfileCoverEditorExample disabled url={EXAMPLE_AVATAR} /> },
];
export default examples;
