import { NotFoundPanel } from "#web/components/blast-ui/NotFoundPanel.tsx";
import { SocialNotFound } from "#web/components/social/SocialPlaceholders.tsx";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";

// Beside the layout, so a malformed receipt link keeps the page that layout supplies.
export default async function PresaleToolNotFound() {
  return (await requestLaunchFlags()).social ? <SocialNotFound /> : <main><NotFoundPanel launch={false} /></main>;
}
