import type { SocialPresalePerson } from "@blast/core/web/contracts/presales.ts";
import { personName } from "@blast/core/web/format.ts";
import { Avatar } from "#web/components/blast-ui/Avatar.tsx";
import { IconButtonLink } from "#web/components/blast-ui/kit/IconButton.tsx";

/** A coin maker's picture beside their name; it opens their profile. The plain picture: a card's ring costs a read of its own. */
export function CreatorProfileLink({ person }: Readonly<{ person: Pick<SocialPresalePerson, "callsign" | "avatar_url"> }>) {
  const name = personName(person, "@");
  return <IconButtonLink aria-label={`View profile for ${name}`} href={`/@${person.callsign}`} prefetch={false} size="xs" title={`View ${name}'s profile`}>
    <Avatar accountId={person.callsign} avatarUrl={person.avatar_url} size={18} />
  </IconButtonLink>;
}
