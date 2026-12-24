import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { ViewerCallsignPreview } from "#web/components/blast-ui/header-profile-preview.ts";
import { PRESET_DEFAULT_PREFS } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { ProfileView } from "#web/app/(app)/(social)/crew/_profile/ProfileView.tsx";
import { SocialViewerProvider } from "../SignInGate";
import { ProfileLoading } from "#web/app/(app)/(social)/crew/_profile/ProfileLoading.tsx";

const profile = { callsign: "kai", display_name: "Kai", avatar_url: null, x_handle: null, verified: false, private: false, portfolio_public: true };
const router: AppRouterInstance = { bfcacheId: "loading-test", push() {}, replace() {}, refresh() {}, prefetch() {}, back() {}, forward() {} };

test("a hard refresh keeps a skeleton until the viewer is resolved instead of flashing Follow and a public portfolio", () => {
  const html = renderToStaticMarkup(<AppRouterContext value={router}><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><SocialViewerProvider signedIn={false} sessionPending><ProfileView nowMs={0} profile={profile} /></SocialViewerProvider></PresetPrefsProvider></AppRouterContext>);
  assert.match(html, /aria-label="Loading profile"/);
  assert.doesNotMatch(html, /<button[^>]*>Follow/);
});

test("the owner route skeleton reserves the counts and the portfolio without inventing an optional crew card", () => {
  const html = renderToStaticMarkup(<AppRouterContext value={router}><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><PathParamsContext value={{ callsign: "kai" }}><SocialViewerProvider signedIn callsign="kai"><ProfileLoading /></SocialViewerProvider></PathParamsContext></PresetPrefsProvider></AppRouterContext>);
  assert.match(html, /inert=""/);
  assert.doesNotMatch(html, /Display name/);
  assert.match(html, /followers/);
  assert.match(html, /following/);
  assert.doesNotMatch(html, /Season Zero.*Crew/);
  // The owner opens on Positions and has a reserved Orders tab.
  const waiting = html.match(/<[^>]*aria-label="Loading positions"[^>]*>/)?.[0] ?? "";
  assert.match(waiting, /aria-busy="true"/);
  assert.doesNotMatch(html, /Reading positions/);
  assert.match(html, /href="#theses"/);
  assert.equal(html.match(/role="tab"/g)?.length, 6);
  assert.match(html, />Orders</);
  assert.doesNotMatch(html, /Presale calls|Created|Backed/);
});


test("unknown ownership never invents owner controls or a private-account denial", () => {
  const html = renderToStaticMarkup(<AppRouterContext value={router}><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><SocialViewerProvider signedIn sessionPending><ProfileView nowMs={0} profile={{ ...profile, private: true }} /></SocialViewerProvider></PresetPrefsProvider></AppRouterContext>);
  assert.match(html, /aria-label="Loading profile"/);
  assert.doesNotMatch(html, /This account is private|>Edit<|>Invites<|>Settings<|>Orders</);
});

test("the first frame holds the owner's menu and its Orders tab once the server names the reader, on their own page only", () => {
  const first = (reader: string | null, page: "route" | "profile") => renderToStaticMarkup(<AppRouterContext value={router}><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><PathParamsContext value={{ callsign: "kai" }}>
    <ViewerCallsignPreview value={reader}><SocialViewerProvider signedIn={false} sessionPending>{page === "route" ? <ProfileLoading /> : <ProfileView nowMs={0} profile={profile} />}</SocialViewerProvider></ViewerCallsignPreview>
  </PathParamsContext></PresetPrefsProvider></AppRouterContext>);
  for (const page of ["route", "profile"] as const) {
    assert.match(first("kai", page), /href="#theses"[\s\S]*>Orders</, page);
    for (const reader of ["mira", null]) assert.doesNotMatch(first(reader, page), /href="#theses"|>Orders</, page);
  }
  // An owner without a thesis has its button from the start; before the profile is known, a line holds the place.
  assert.match(first("kai", "profile"), />Add your thesis</);
  assert.doesNotMatch(first("kai", "route"), />Add your thesis</);
});
