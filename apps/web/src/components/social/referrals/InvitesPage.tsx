"use client";

import { useQuery } from "@tanstack/react-query";
import { useState, useSyncExternalStore } from "react";
import { referralLinkSchema, referralPath, REFERRAL_LINK_PATH } from "@blast/core/modules/social/referrals/contracts.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { unwrapApiResult, VIEWER_STALE_MS } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { INVITE_NAMES, INVITE_TABS, type InviteTab } from "#web/components/blast-ui/blocks/profile/tool-tabs.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DiagnosticCode, DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { InvitesIcon } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { PageTabs } from "#web/components/blast-ui/PageTabs.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { profilePath } from "#web/components/blast-ui/nav.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { BackBar } from "#web/components/blast-ui/PageBack.tsx";
import { SignInLink, useSocialViewer } from "../SignInGate";
import { InvitedPeople } from "./InvitedPeople.tsx";
import { InvitesFrame, LinkControls } from "./InvitesFrame.tsx";
import { ReferralPayments } from "./ReferralPayments.tsx";
import styles from "./InvitesPage.module.css";

const LINK_UNAVAILABLE = "Your invite link couldn’t load";
const noToken = async () => null;
const noSubscription = () => () => {};
const browserOrigin = () => window.location.origin;
const siteOrigin = () => SITE_ORIGIN;

export function InvitesPage({ embedded = false, pending = false }: Readonly<{ embedded?: boolean; pending?: boolean }> = {}) {
  const { callsign, sessionPending, signedIn, getAccessToken } = useSocialViewer();
  let content;
  if (pending || sessionPending) {
    content = <InvitesFrame />;
  } else if (!signedIn) {
    content = <EmptyState action={<SignInLink />} framed icon={<InvitesIcon />} title="Sign in to see your invites" />;
  } else if (callsign === null) {
    content = <EmptyState action={<KitButtonLink href="/sign-in?next=%2Finvites" variant="primary">Finish setup</KitButtonLink>} framed title="Finish setting up your account" />;
  } else {
    content = <Invites callsign={callsign} getAccessToken={getAccessToken ?? noToken} key={callsign} />;
  }

  return (
    <article aria-labelledby="invites-title">
      {embedded ? null : <BackBar href={callsign ? profilePath(callsign) : "/"} label={callsign ? "Profile" : "Home"} />}
      <PageHeader title="Invites" titleId="invites-title" />
      {content}
    </article>
  );
}

type Viewer = Readonly<{ callsign: string; getAccessToken: () => Promise<string | null> }>;

/** The link to share, then who came through it and what that paid. */
function Invites(viewer: Viewer) {
  const [tab, setTab] = useState<InviteTab>("people");
  useListContent("profile:invites", tab, setTab, { restoreOnMount: true });
  return <div className={styles.page}>
    <InviteLink {...viewer} />
    <PageTabs group="invites" label="Your invites" names={INVITE_NAMES} onTab={setTab} tab={tab} tabs={INVITE_TABS}>
      {tab === "people" ? <InvitedPeople {...viewer} /> : <ReferralPayments {...viewer} />}
    </PageTabs>
  </div>;
}

function InviteLink({ callsign, getAccessToken }: Viewer) {
  const toast = useToast();
  const origin = useSyncExternalStore(noSubscription, browserOrigin, siteOrigin);
  const link = useQuery({
    queryKey: queryKeys.me.referralLink(callsign),
    staleTime: VIEWER_STALE_MS,
    queryFn: async ({ signal }) => unwrapApiResult(await callSocialApi(
      { getAccessToken, signal }, REFERRAL_LINK_PATH, { method: "GET" }, referralLinkSchema,
    )),
  }, useAppQueryClient());

  if (!link.data && link.isError) {
    return (
      <EmptyState
        action={<KitButton size="sm" loading={link.isFetching} loadingLabel="Retrying invite link" onClick={() => void link.refetch()}>Try again</KitButton>}
        framed
        role="alert"
        title={LINK_UNAVAILABLE}
      >
        <DiagnosticCode generic={LINK_UNAVAILABLE} message={publicErrorMessage(link.error, LINK_UNAVAILABLE)} />
      </EmptyState>
    );
  }

  // Until the link arrives the field is a skeleton and both actions stand still, disabled, in their real sizes.
  const url = link.data ? new URL(referralPath(link.data.referral_code ?? callsign), origin).href : null;

  function reportLinkError(message: string, code: string) {
    toast(message, {
      tone: "error",
      titleContent: <DiagnosticText message={diagnosticMessage(message, { code })} />,
    });
  }

  async function copy() {
    if (!url) return false;
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      reportLinkError("Copying is blocked here. Select the link instead.", "request_failed");
      return false;
    }
  }

  async function share() {
    if (!url) return;
    if (typeof navigator.share !== "function") {
      if (await copy()) toast("Invite link copied");
      return;
    }
    try {
      await navigator.share({ title: "Join me on Blast", url });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        reportLinkError("Sharing is blocked here. Copy the link instead.", "SHARE_UNAVAILABLE");
      }
    }
  }

  return <LinkControls url={url} onCopy={copy} onShare={() => void share()} />;
}
