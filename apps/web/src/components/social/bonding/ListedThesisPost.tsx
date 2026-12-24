"use client";

import { useContext, useId, useState, type MouseEvent, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { COIN_THESES_PER_ACCOUNT_DAY, type CoinThesis, type CoinThesisEligibility, type CoinThesisRefusal } from "@blast/core/web/contracts/coin-theses.ts";
import { personName } from "@blast/core/lib/format.ts";
import { SETTINGS_PATH } from "#web/components/blast-ui/nav.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { PositionStamp, type StampLive } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { mainActionForm } from "#web/components/blast-ui/kit/main-action-form.ts";
import { VerifiedMark } from "#web/components/blast-ui/kit/Tag.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { fetchThesisEligibility, postCoinThesis } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { checkThesis, postLabel } from "#web/components/social/post/thesis-check.ts";
import { ThesisCard, ThesisCardTitle, ThesisField } from "#web/components/social/post/ThesisBox.tsx";
import { WHY_TEXT_MESSAGES } from "#web/components/social/post/why-client.ts";
import type { ApiResult } from "#web/components/social/social-api.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { QueryRefusal, healsByItself, recheckFailed } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSignInGate, useSocialViewer } from "../SignInGate.tsx";
import { SocialAccountContext } from "../use-social-account.ts";
import { factsOf } from "./thesis-facts.tsx";
import { HOLDS_NOW, positionOf, refusalCopy, stampFigures, stampLive, type ThesisPosition } from "./thesis-stamp.ts";
import styles from "./ListedThesisPost.module.css";

const signedOut = async () => null;
/** How long the position a thesis would carry stays fresh, and how often wallets still syncing are asked again. */
const ELIGIBILITY_MS = 30_000;

type Props = Readonly<{ coinType: string; symbol: string; onPosted: (thesis: CoinThesis) => void }>;

/**
 * A listed coin's thesis box, mounted only once its theses have loaded. A visitor gets the sign-in action; a signed-in
 * viewer the box with the position their thesis will carry, or what stops them. Nothing when the server won't say.
 */
export function ListedThesisPost(props: Props) {
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  if (viewer.signingOut) return <EmptyBox />;
  if (gate.sessionPending) return <BoxSkeleton />;
  if (!viewer.signedIn) return <ClosedBox symbol={props.symbol}><KitButtonLink href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} size="lg">Sign in to post</KitButtonLink></ClosedBox>;
  return <SignedInBox key={viewer.sessionIdentity} {...props} />;
}

function SignedInBox({ coinType, symbol, onPosted }: Props) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const getAccessToken = viewer.getAccessToken ?? signedOut;
  // Kept here, so a draft outlives a reading that says the wallets are syncing.
  const [text, setText] = useState("");
  const eligibilityKey = queryKeys.me.thesisEligibility(viewer.sessionIdentity ?? viewer.callsign ?? "", coinType);
  const eligibility = useQuery({
    queryKey: eligibilityKey,
    queryFn: ({ signal }) => fetchThesisEligibility(getAccessToken, coinType, signal),
    staleTime: ELIGIBILITY_MS,
    retryOnMount: (query) => healsByItself(query.state.error),
    refetchInterval: (query) => query.state.data?.reason === "syncing" ? pollInterval(ELIGIBILITY_MS, query) : recheckFailed(query),
  }, client);
  // Once its retries ran out the box waits empty, through each recheck, rather than shimmer on.
  if (eligibility.isPending) return eligibility.isFetchedAfterMount ? <EmptyBox /> : <BoxSkeleton />;
  const refusal = refusalOf(eligibility.data, eligibility.error);
  if (refusal) return <ClosedBox symbol={symbol}><Refusal reason={refusal} symbol={symbol} /></ClosedBox>;
  // An outage keeps the box's place while the read is asked again; a definite answer leaves the theses without one.
  if (!eligibility.data?.stamp) return healsByItself(eligibility.error) ? <EmptyBox /> : null;
  return (
    <Composer coinType={coinType} position={positionOf(eligibility.data.stamp)} symbol={symbol} text={text} onText={setText}
      post={(body) => postCoinThesis({ getAccessToken }, coinType, body)}
      onPosted={(thesis) => { setText(""); onPosted(thesis); }}
      // Either answer is newer than the position the box shows.
      onAnswered={() => void client.invalidateQueries({ queryKey: eligibilityKey })} />
  );
}

/** What stops the viewer, or null when they may post or it could not be read. An account still to be set up has no callsign. */
function refusalOf(data: CoinThesisEligibility | undefined, error: Error | null): CoinThesisRefusal | null {
  if (data) return data.reason === "holds" || data.reason === "traded" ? null : data.reason;
  return error instanceof QueryRefusal && error.code === "account_required" ? "no_callsign" : null;
}

/** What stops them: the fix itself when there is one to press, else one quiet sentence. */
function Refusal({ reason, symbol }: Readonly<{ reason: CoinThesisRefusal; symbol: string }>) {
  const gate = useSignInGate();
  const run = useShellActions();
  const copy = refusalCopy(reason, symbol);
  if (reason === "no_callsign") return <KitButtonLink href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} size="lg">{copy}</KitButtonLink>;
  if (reason === "no_wallet") {
    const linkWallet = (event: MouseEvent) => { if (run("openWalletLink")) event.preventDefault(); };
    return <KitButtonLink href={SETTINGS_PATH} onClick={linkWallet} prefetch={false} size="lg">{copy}</KitButtonLink>;
  }
  return <p className={styles.note} role="status">{copy}</p>;
}

/**
 * The thesis as it will be posted: who writes it and the position it carries, in the posted row's own columns, over
 * the words. What stops the words is on Post; what stopped the post is on the line kept under them.
 */
function Composer({ coinType, position, symbol, text, onText, post, onPosted, onAnswered }: Readonly<{
  coinType: string;
  position: ThesisPosition;
  symbol: string;
  text: string;
  onText: (text: string) => void;
  post: (text: string) => Promise<ApiResult<CoinThesis>>;
  onPosted: (thesis: CoinThesis) => void;
  onAnswered: () => void;
}>) {
  const [failure, setFailure] = useState<string | null>(null);
  const client = useAppQueryClient();
  const write = useMutation({
    mutationFn: post,
    onSuccess: (result) => { if (result.status === "ok") void client.invalidateQueries({ queryKey: queryKeys.home.coinTheses(coinType) }); },
  }, client);
  const stamp = useId();
  const checked = checkThesis(text);

  async function submit() {
    if (!checked.text || write.isPending) return;
    setFailure(null);
    const result = await write.mutateAsync(checked.text).catch(() => ({ status: "error" }) as const);
    if (result.status === "ok" || (result.status === "refused" && (result.code === "not_eligible" || result.code === "position_syncing"))) onAnswered();
    if (result.status === "ok") return onPosted(result.body);
    setFailure(postFailureMessage(result));
  }

  return (
    <form className={styles.box} aria-label="Post a thesis" {...mainActionForm}>
      <ThesisCard open head={<><Me /><div id={stamp}><MyStamp position={position} symbol={symbol} /></div></>}>
        <ThesisField text={text} onText={(next) => { onText(next); setFailure(null); }} label="Your thesis" placeholder={whyThis(symbol)}
          describedBy={stamp} disabled={write.isPending} failure={failure} onSubmit={() => void submit()}
          action={<KitButton type="submit" size="lg" variant="primary" disabled={!checked.text} onClick={() => void submit()} status={write.isPending ? "busy" : "idle"}>{postLabel(checked.problem)}</KitButton>} />
      </ThesisCard>
    </form>
  );
}

/** The question a thesis answers, in the field and on the box that can't take one yet. */
const whyThis = (symbol: string) => `Why $${symbol}?`;

/** The viewer as their theses show them. */
function Me() {
  const viewer = useSocialViewer();
  const account = useContext(SocialAccountContext)?.account;
  const person = account ?? { callsign: viewer.callsign ?? "you" };
  return (
    <div className={styles.me}>
      <AvatarBall decorative name={personName(person)} src={account?.avatar_url} toneKey={person.callsign} />
      <ThesisCardTitle>{personName(person, "@")}</ThesisCardTitle>
      {account?.verified ? <VerifiedMark size="s" tip /> : null}
    </div>
  );
}

/** What a post tells people about a writer whose shared wallets show no position. */
const SHOWS_HOLDER: StampLive = { text: "Shows you hold or traded" };

/** The position the thesis will carry for good, and under it whatever a post tells people that the figures here don't. */
function MyStamp({ position, symbol }: Readonly<{ position: ThesisPosition; symbol: string }>) {
  const { amountsHidden } = useShellPrefs();
  const label = "Position on your thesis";
  if (position.kind === "private") return <PositionStamp label={label} figures={stampFigures(position)} live={SHOWS_HOLDER} facts={[]} />;
  if (position.kind === "none") return <PositionStamp label={label} figures={stampFigures(position)} live={stampLive(position, null) ?? SHOWS_HOLDER} facts={factsOf(position, symbol)} />;
  if (amountsHidden) return <PositionStamp label={label} figures={{ share: null, value: HIDDEN_AMOUNT }} live={{ text: "Shows your size" }} facts={[]} />;
  // Quiet in a list, a dust position is the viewer's own here.
  return <PositionStamp label={label} figures={{ ...stampFigures(position), muted: false }} live={{ ...HOLDS_NOW, tone: "up" }} facts={factsOf(position, symbol)} />;
}

/** The box when there is nothing to write yet: what goes here, over the one thing to do or to know first. */
function ClosedBox({ symbol, children }: Readonly<{ symbol: string; children: ReactNode }>) {
  return (
    <div className={styles.box}>
      <ThesisCard head={<ThesisCardTitle>{whyThis(symbol)}</ThesisCardTitle>}>{children}</ThesisCard>
    </div>
  );
}

/** The box's place with nothing in it, so the theses under it stay put. */
function EmptyBox() {
  return <div className={styles.box} />;
}

/** The box at its own size while the session or the position is read. */
function BoxSkeleton() {
  return (
    <SkeletonRegion className={styles.box} label="Checking your position">
      <ThesisCard open head={<>
        <div className={styles.me}><SkeletonBox className={styles.face} round /><ThesisCardTitle><SkeletonText>Your name</SkeletonText></ThesisCardTitle></div>
        <SkeletonText>1.2% $4.3K</SkeletonText>
      </>}><SkeletonText>Why this coin?</SkeletonText></ThesisCard>
    </SkeletonRegion>
  );
}

/** The refusals a viewer can meet here, each short enough for the line beside Post on a phone. */
const POST_REFUSALS: ReadonlyMap<string, string> = new Map([
  ["position_syncing", "Your wallets are syncing."],
  ["not_eligible", "For holders and past traders."],
  ["thesis_limit", `${COIN_THESES_PER_ACCOUNT_DAY} theses per 24 hours.`],
  ["coin_busy", "Busy now. Try again soon."],
  ["not_found", "Theses are closed here."],
  ["blocked_term", "One word isn’t allowed."],
  ["rate_limited", "Too fast. Try again soon."],
  ["unauthorized", "Sign in again to post."],
  ...Object.entries(WHY_TEXT_MESSAGES),
]);

/** The words for a refused or failed post; one nobody expected comes with its code, on the same line. */
function postFailureMessage(result: Exclude<ApiResult<unknown>, { status: "ok" }>): string {
  const known = result.status === "refused" ? POST_REFUSALS.get(result.code) : undefined;
  return known ?? diagnosticMessage(result.status === "refused" || result.httpStatus ? "Couldn’t post. Try again." : "Couldn’t connect. Try again.", result);
}
