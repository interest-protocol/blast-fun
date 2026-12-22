import { NotFoundPanel } from "#web/components/blast-ui/NotFoundPanel.tsx";
import { SocialNotFound } from "#web/components/social/SocialPlaceholders.tsx";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";

// `notFound()` from the list or a sale page: inside whatever page the app layout supplies.
export default async function PresaleSalesNotFound() {
  return (await requestLaunchFlags()).social ? <SocialNotFound /> : <main><NotFoundPanel launch={false} /></main>;
}
