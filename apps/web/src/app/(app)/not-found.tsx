import { NotFoundPanel } from "#web/components/blast-ui/NotFoundPanel.tsx";
import { SocialNotFound } from "#web/components/social/SocialPlaceholders.tsx";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";

// `notFound()` from any page or layout below, so the 404 keeps whatever page the app layout supplies.
export default async function AppNotFound() {
  return (await requestLaunchFlags()).social ? <SocialNotFound /> : <NotFoundPanel launch={false} />;
}
