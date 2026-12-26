import { queryOptions, useQuery } from "@tanstack/react-query";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { CREATOR_LINKS_PATH, creatorLinksSchema, type CREATOR_LINK_FIELDS, type CreatorLinks } from "@blast/core/web/contracts/creator-claims.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { EDIT_DETAILS_FIELDS, editFieldMessage, editInputValue } from "#web/components/presale-pages/sale-details.ts";
import { callSocialApi, type ApiResult, type SocialApiOptions } from "#web/components/social/social-api.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { claimPathSupports } from "#web/components/social/claim/claims.ts";
import { fetchCreatorCapsEligibility } from "#web/components/social/claim/creator-caps-client.ts";
import { useShellClaimPath } from "#web/components/social/feed-ui/shell-bridge.tsx";
import { walletIdentityQuery, walletIdentityScope } from "#web/components/social/queries.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { QueryRefusal, unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { TRADE_REFRESH_MS } from "./creator-rewards.ts";

/**
 * The coin's website, X, Telegram, docs and audit links, edited by its creator: the account that
 * can claim the creator caps (or holds the claimed metadata cap). The links live off chain in the
 * launch's publication, so no wallet signs. The server decides who may edit: a refusal hides this.
 */
export const LINK_FIELDS = EDIT_DETAILS_FIELDS.filter((field) => field.key !== "tagline");
export type LinkKey = (typeof CREATOR_LINK_FIELDS)[number];
export type LinkValues = Readonly<Record<LinkKey, string>>;

const noToken = async () => null;

function linksPath(launchId: string) {
  return `${CREATOR_LINKS_PATH}?${new URLSearchParams({ launch_id: launchId })}`;
}

export function fetchCreatorLinks(options: SocialApiOptions, launchId: string): Promise<ApiResult<CreatorLinks>> {
  return callSocialApi(options, linksPath(launchId), { method: "GET" }, creatorLinksSchema);
}

export function saveCreatorLinks(options: SocialApiOptions, launchId: string, values: LinkValues): Promise<ApiResult<CreatorLinks>> {
  return callSocialApi(options, CREATOR_LINKS_PATH, { method: "PUT", body: { launch_id: launchId, ...values } }, creatorLinksSchema);
}

/** What the inputs show: links without their scheme, as the presale editor shows them. */
export function linkValuesOf(links: CreatorLinks): LinkValues {
  const bare = (url: string) => url.replace(/^https?:\/\//i, "");
  return { site: bare(links.site), x_handle: links.x_handle, telegram: links.telegram, docs_url: bare(links.docs_url), audit_url: bare(links.audit_url) };
}

export const LINK_REFUSALS: Readonly<Record<string, string>> = {
  invalid_link: "One of the links isn't a web address.",
  invalid_x_handle: "That X handle isn't valid.",
  invalid_telegram: "That Telegram link isn't valid.",
  not_creator_recipient: "Only the coin's creator can edit its links.",
};

type Viewer = ReturnType<typeof useSocialViewer>;

/**
 * Whether the viewer may claim the launch's creator caps (the Creator card's claim button reads the
 * same query): null when they may once they set up a Blast wallet, an error when they may not.
 */
export function creatorCapsEligibilityQuery(viewer: Viewer, launchId: string) {
  const getAccessToken = viewer.getAccessToken ?? noToken;
  return queryOptions({
    queryKey: queryKeys.me.creatorCaps(walletIdentityScope(viewer), launchId),
    queryFn: async ({ signal }) => {
      const result = await fetchCreatorCapsEligibility({ getAccessToken, signal }, launchId);
      if (result.status === "refused" && result.code === "blast_wallet_missing" && result.reasons?.includes("creator_recipient_verified")) return null;
      return unwrapApiResult(result);
    },
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/** The wallet holding a claimed launch's curve fee cap: public, shared by every viewer of the coin. */
export function curveFeeCapOwnerQuery(capId: string) {
  return queryOptions({
    queryKey: [...queryKeys.public, "curve-fee-cap-owner", capId],
    queryFn: async ({ signal }) => {
      const response = await gatedFetch(`/api/launchpad/creator-caps/${capId}`, { signal });
      if (!response.ok) throw new Error("Creator cap unavailable");
      const { owner }: { owner?: unknown } = await response.json();
      return typeof owner === "string" && SUI_OBJECT_ID_PATTERN.test(owner) ? normalizeSuiAddress(owner) : null;
    },
  });
}

/** `capId`: null once the claim left no cap, absent while the launch itself is not read. */
export type CreatorLinksGate = Readonly<{ launchId: string; visible: boolean; recipientPending: boolean; capId?: string | null;
  /** The wallet was already seen to hold the metadata cap, which the server accepts by itself. */
  verified?: boolean;
}>;

/** The refusals that say the rights are someone else's. Any other failed read says nothing about the viewer. */
const NOT_THE_CREATOR = new Set(["not_creator_recipient", "blast_wallet_missing"]);

/** Before the claim: whether the viewer may claim the creator caps. */
function useMayClaimCaps(launchId: string, enabled: boolean): boolean | null {
  const viewer = useSocialViewer();
  // The card's claim button already reads eligibility when this shell can claim; only read it here
  // when it does not, so the check runs once.
  const claimButtonReads = claimPathSupports(useShellClaimPath(), "claim_creator_caps");
  const eligibility = useQuery({ ...creatorCapsEligibilityQuery(viewer, launchId), enabled: enabled && !claimButtonReads }, useAppQueryClient());
  if (eligibility.error instanceof QueryRefusal && NOT_THE_CREATOR.has(eligibility.error.code)) return false;
  return eligibility.data === undefined ? null : true;
}

/** After the claim: whether the viewer's wallet holds the caps (both caps go to the claimant). */
function useHoldsCaps(capId: string | null | undefined, enabled: boolean): boolean | null {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const wallet = useQuery({ ...walletIdentityQuery(walletIdentityScope(viewer), viewer.getAccessToken ?? noToken), enabled: enabled && !!capId }, client);
  const address = wallet.data?.address ? normalizeSuiAddress(wallet.data.address) : null;
  const owner = useQuery({ ...curveFeeCapOwnerQuery(capId ?? ""), enabled: enabled && !!address && !!capId, staleTime: TRADE_REFRESH_MS }, client);
  if (capId === null) return false;
  if (wallet.data === undefined || (address && owner.data === undefined)) return null;
  return !!address && owner.data === address;
}

/**
 * Whether this viewer looks like the creator, from reads the card makes anyway; null until they
 * answer. Only then does the links read run, so other viewers add no request. The server decides.
 */
function useLooksLikeCreator({ launchId, visible, recipientPending, capId }: CreatorLinksGate): boolean | null {
  const mayClaim = useMayClaimCaps(launchId, visible && recipientPending);
  const holds = useHoldsCaps(capId, visible && !recipientPending);
  return recipientPending ? mayClaim : holds;
}

/** Everyone sees what a coin earns its creator. For the creator it is their own money, so it hides with their balances, and until we know. */
export function useOwnFeesHidden({ launchId, visible, recipientPending, capId }: CreatorLinksGate): boolean {
  const { signedIn, sessionPending } = useSocialViewer();
  const { amountsHidden } = useShellPrefs();
  const creator = useLooksLikeCreator({ launchId, visible: visible && signedIn && !sessionPending && amountsHidden, recipientPending, capId });
  return amountsHidden && (signedIn || !!sessionPending) && creator !== false;
}

/** The links the viewer may edit, read only once they look like the creator: null hides the editor. */
export function useCreatorLinks(gate: CreatorLinksGate) {
  const { launchId } = gate;
  const viewer = useSocialViewer();
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const looksLikeCreator = useLooksLikeCreator({ ...gate, visible: gate.visible && !gate.verified });
  const creator = gate.verified || looksLikeCreator;
  const links = useQuery({
    queryKey: queryKeys.me.creatorLinks(walletIdentityScope(viewer), launchId),
    queryFn: async ({ signal }) => {
      const result = await fetchCreatorLinks({ getAccessToken, signal }, launchId);
      // Not the creator, or no Blast publication to hold the links: nothing to edit.
      if (result.status === "refused" && (result.code === "not_creator_recipient" || result.code === "not_found")) return null;
      return unwrapApiResult(result);
    },
    enabled: creator === true,
    staleTime: Infinity,
    retry: 1,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }, useAppQueryClient());
  return creator ? links.data ?? null : null;
}

/** Each field's problem, empty when it is fine: the presale editor's rules. */
export function linkErrors(values: LinkValues): Record<LinkKey, string> {
  return Object.fromEntries(LINK_FIELDS.map((field) => [field.key, editFieldMessage(field.key, values[field.key as LinkKey])])) as Record<LinkKey, string>;
}

/** What a field keeps of a typed or pasted value (a pasted X or Telegram link keeps its handle). */
export function linkInputValue(key: LinkKey, value: string): string {
  return editInputValue(key, value);
}
