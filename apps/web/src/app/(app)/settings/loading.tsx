import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { PendingPage } from "#web/components/social/PendingPage.tsx";
import { SettingsBackBar } from "#web/components/social/settings/SettingsBackBar.tsx";
import { SettingsScreen } from "#web/components/social/settings/SettingsScreen.tsx";

/** The page itself: its groups hold their shape while the account loads. */
export default function Loading() {
  return (
    <PendingPage>
      <SettingsBackBar />
      <PageHeader title="Settings" />
      <SettingsScreen />
    </PendingPage>
  );
}
