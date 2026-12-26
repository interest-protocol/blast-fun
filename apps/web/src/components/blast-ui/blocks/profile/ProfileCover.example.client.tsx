"use client";

import { ProfileCoverEditor } from "./ProfileCover.tsx";

/** The cover editor with choose and remove handlers that do nothing, for the catalog. */
export function ProfileCoverEditorExample(props: Readonly<{ url: string | null; canUpload?: boolean; disabled?: boolean }>) {
  return <ProfileCoverEditor canUpload disabled={false} {...props} choose={() => {}} remove={() => {}} />;
}
