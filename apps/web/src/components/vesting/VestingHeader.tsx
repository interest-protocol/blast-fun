import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PlusIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";

/**
 * The title and actions of both vesting lists, on `/vesting`, on a profile and while either loads.
 * `mineHref` turns it into Explore, with the way back to your own list.
 */
export function VestingHeader({ mineHref }: Readonly<{ mineHref?: string }>) {
  return <PageHeader title={mineHref ? "Explore vestings" : "My vestings"} actions={<>
    <KitButtonLink href={mineHref ?? "/vesting"}>{mineHref ? "My vestings" : "Explore"}</KitButtonLink>
    <KitButtonLink aria-label="Create vesting" href="/vesting/new" icon={<PlusIcon />} variant="primary">Create</KitButtonLink>
  </>} />;
}
