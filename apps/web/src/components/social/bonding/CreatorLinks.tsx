"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { CREATOR_LINKS_PATH, creatorLinksSchema, type CREATOR_LINK_FIELDS, type CreatorLinks } from "@blast/core/web/contracts/creator-claims.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitDialogHeader, KitDialogPopup } from "#web/components/blast-ui/kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { GlobeIcon } from "#web/components/blast-ui/Icons.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { EDIT_DETAILS_FIELDS, editFieldMessage, editInputValue } from "#web/components/presale-pages/sale-details.ts";
import { callSocialApi, type ApiResult, type SocialApiOptions } from "#web/components/social/social-api.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { walletIdentityScope } from "#web/components/social/queries.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import styles from "#web/components/blast-ui/blocks/coin/EditCoin.module.css";

/**
 * The coin's website, X, Telegram, docs and audit links, edited by its creator: the account that
 * can claim the creator caps (or holds the claimed metadata cap). The links live off chain in the
 * launch's publication, so no wallet signs. The server decides who may edit: a refusal hides this.
 */
const FIELDS = EDIT_DETAILS_FIELDS.filter((field) => field.key !== "tagline");
type Key = (typeof CREATOR_LINK_FIELDS)[number];
type Values = Readonly<Record<Key, string>>;

const noToken = async () => null;

function linksPath(launchId: string) {
  return `${CREATOR_LINKS_PATH}?${new URLSearchParams({ launch_id: launchId })}`;
}

export function fetchCreatorLinks(options: SocialApiOptions, launchId: string): Promise<ApiResult<CreatorLinks>> {
  return callSocialApi(options, linksPath(launchId), { method: "GET" }, creatorLinksSchema);
}

export function saveCreatorLinks(options: SocialApiOptions, launchId: string, values: Values): Promise<ApiResult<CreatorLinks>> {
  return callSocialApi(options, linksPath(launchId), { method: "PUT", body: { launch_id: launchId, ...values } }, creatorLinksSchema);
}

/** What the inputs show: links without their scheme, as the presale editor shows them. */
function valuesOf(links: CreatorLinks): Values {
  const bare = (url: string) => url.replace(/^https?:\/\//i, "");
  return { site: bare(links.site), x_handle: links.x_handle, telegram: links.telegram, docs_url: bare(links.docs_url), audit_url: bare(links.audit_url) };
}

const REFUSALS: Readonly<Record<string, string>> = {
  invalid_link: "One of the links isn't a web address.",
  invalid_x_handle: "That X handle isn't valid.",
  invalid_telegram: "That Telegram link isn't valid.",
  not_creator_recipient: "Only the coin's creator can edit its links.",
};

export function CreatorLinksEditor({ launchId, visible }: Readonly<{ launchId: string; visible: boolean }>) {
  const viewer = useSocialViewer();
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const links = useQuery({
    queryKey: queryKeys.me.creatorLinks(walletIdentityScope(viewer), launchId),
    queryFn: async ({ signal }) => {
      const result = await fetchCreatorLinks({ getAccessToken, signal }, launchId);
      // Not the creator, or no publication: nothing to edit.
      return result.status === "ok" ? result.body : null;
    },
    enabled: visible,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }, useAppQueryClient());
  if (!links.data) return null;
  return <LinksSheet launchId={launchId} links={links.data} />;
}

function LinksSheet({ launchId, links }: Readonly<{ launchId: string; links: CreatorLinks }>) {
  const [open, setOpen] = useState(false);
  const phone = usePhoneLayout();
  const close = () => setOpen(false);
  const body = open ? <LinksForm key={JSON.stringify(links)} launchId={launchId} links={links} close={close} /> : null;
  return <KitSheet open={open} onOpenChange={setOpen}>
    <KitSheetTrigger aria-label="Edit coin links" render={<KitButton variant="text" size="lg" />}>
      <GlobeIcon />Links
    </KitSheetTrigger>
    {phone ? <KitSheetPopup>
      <KitSheetHeader title="Edit links" />
      {body}
    </KitSheetPopup> : <KitDialogPopup>
      <KitDialogHeader title="Edit links" />
      {body}
    </KitDialogPopup>}
  </KitSheet>;
}

function LinksForm({ launchId, links, close }: Readonly<{ launchId: string; links: CreatorLinks; close: () => void }>) {
  const id = useId();
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const router = useRouter();
  const toast = useToast();
  const [values, setValues] = useState(() => valuesOf(links));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const errors = Object.fromEntries(FIELDS.map((field) => [field.key, editFieldMessage(field.key, values[field.key as Key])])) as Record<Key, string>;
  const bad = Object.values(errors).some(Boolean);
  const unchanged = FIELDS.every((field) => values[field.key as Key] === valuesOf(links)[field.key as Key]);

  async function save() {
    if (saving || bad) return;
    setSaving(true);
    setMessage("");
    const saved = await saveCreatorLinks({ getAccessToken: viewer.getAccessToken ?? noToken }, launchId, values).finally(() => setSaving(false));
    if (saved.status !== "ok") {
      setMessage((saved.status === "refused" && REFUSALS[saved.code]) || "Couldn't save the links. Try again.");
      return;
    }
    client.setQueryData(queryKeys.me.creatorLinks(walletIdentityScope(viewer), launchId), saved.body);
    toast("Links saved", { sub: "The coin page shows them within a minute." });
    close();
    router.refresh();
  }

  return <form className={styles.form} onSubmit={(event) => {
    event.preventDefault();
    void save();
  }}>
    <p className={styles.note}>Leave a field empty to remove that link.</p>
    <fieldset disabled={saving}>
      {FIELDS.map((field) => {
        const key = field.key as Key;
        const error = errors[key];
        return <label htmlFor={`${id}-${key}`} key={key}>{field.label}
          <TextField id={`${id}-${key}`} value={values[key]} maxLength={field.maxLength} autoCapitalize="none" autoComplete="off" spellCheck={false}
            placeholder={(field.pre ?? "") + field.placeholder} aria-invalid={error ? true : undefined} aria-describedby={`${id}-${key}-msg`}
            onChange={(event) => {
              const value = editInputValue(key, event.currentTarget.value);
              setValues((current) => ({ ...current, [key]: value }));
              setMessage("");
            }} />
          <span id={`${id}-${key}-msg`} className={styles.note} aria-live="polite">{error}</span>
        </label>;
      })}
    </fieldset>
    <p role="status" className={styles.note}>{message}</p>
    <KitButton type="submit" variant="primary" size="xl" block disabled={bad || unchanged} loading={saving} loadingLabel="Saving links">
      Save links
    </KitButton>
  </form>;
}
