import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PlusIcon } from "#web/components/blast-ui/kit/icons.tsx";

/** My vestings' title and actions: one copy for the page and for its loading fallback, so the header never changes when the page lands. */
export function VestingHeader() {
  return <PageHeader title="My vestings" actions={<>
    <KitButtonLink href="/vesting?view=explore" size="sm" variant="text">Explore</KitButtonLink>
    <KitButtonLink href="/vesting/new" size="sm" variant="primary" icon={<PlusIcon />}>Create</KitButtonLink>
  </>} />;
}
