import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { SettingsBackBar } from "#web/components/social/settings/SettingsBackBar.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";

export default function Loading() {
  return (
    <>
      <SettingsBackBar />
      <PageHeader title="Settings" />
      <PendingPanel framed label="Loading account settings" />
    </>
  );
}
