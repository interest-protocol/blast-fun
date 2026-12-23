import type { SocialPresalePerson } from "@blast/core/web/contracts/presales.ts";
import { personName } from "@blast/core/web/format.ts";
import { IconButtonLink } from "#web/components/blast-ui/kit/IconButton.tsx";
import { PersonAvatar } from "./PersonAvatar.tsx";

/** A coin maker's picture beside their name; it opens their profile. */
export function CreatorProfileLink({ person }: Readonly<{ person: Pick<SocialPresalePerson, "callsign" | "avatar_url"> }>) {
  const name = personName(person, "@");
  return <IconButtonLink aria-label={`View profile for ${name}`} href={`/@${person.callsign}`} prefetch={false} size="xs" title={`View ${name}'s profile`}>
    <PersonAvatar person={person} size={18} />
  </IconButtonLink>;
}
