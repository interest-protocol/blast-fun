"use client";

import { useContext, useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { localTime } from "@blast/core/web/format.ts";
import type { CoinThesisEligibility, CoinThesisRefusal, CoinThesisStamp } from "@blast/core/web/contracts/coin-theses.ts";
import { personName } from "@blast/core/lib/format.ts";
import { SETTINGS_PATH } from "#web/components/blast-ui/nav.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { mainActionForm } from "#web/components/blast-ui/kit/main-action-form.ts";
import { VerifiedMark } from "#web/components/blast-ui/kit/Tag.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { checkThesis, postLabel } from "#web/components/social/post/thesis-check.ts";
import { ThesisCard, ThesisCardTitle, ThesisField } from "#web/components/social/post/ThesisBox.tsx";
import { QueryRefusal, healsByItself, recheckFailed } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSignInGate, useSocialViewer } from "../SignInGate.tsx";
import { SocialAccountContext } from "../use-social-account.ts";
import { postFailureMessage, refusalCopy } from "./post-failure.ts";
import { fetchThesisEligibility, postBoughtThesis } from "./thesis-client.ts";
import { useThesisDraft } from "./thesis-window.ts";
import { VIEWER_LEFT, useThesisPost, useThesisTurn } from "./use-theses.ts";
import styles from "./ThesisWriter.module.css";

const signedOut = async () => null;
/** How long the position a thesis would carry stays fresh, and how often wallets still syncing are asked again. */
const ELIGIBILITY_MS = 30_000;
/** How often it is asked right after a buy, until the server has seen it, and how many answers it is given for that. */
const BOUGHT_MS = 3_000;
const BOUGHT_ANSWERS = 10;

type Props = Readonly<{ coinType: string; symbol: string }>;

/**
 * A coin's thesis box, mounted only once its theses have loaded. A visitor gets the sign-in action; a signed-in viewer
 * the box with what people will see of their position, or what stops them. Nothing when the server won't say.
 */
export function ThesisWriter(props: Props) {
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  if (viewer.signingOut) return <EmptyBox />;
  if (gate.sessionPending) return <BoxSkeleton />;
  if (!viewer.signedIn) return <ClosedBox symbol={props.symbol}><KitButtonLink href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} size="lg">Sign in to post</KitButtonLink></ClosedBox>;
  return <SignedInBox key={viewer.sessionIdentity} {...props} />;
}

/** Whether the viewer may write on the coin, and the position a thesis would carry. */
function useEligibility(coinType: string, bought = false) {
  const viewer = useSocialViewer();
  const getAccessToken = viewer.getAccessToken ?? signedOut;
  return useQuery({
    queryKey: queryKeys.me.thesisEligibility(viewer.sessionIdentity ?? viewer.callsign ?? "", coinType),
    queryFn: ({ signal }) => fetchThesisEligibility(getAccessToken, coinType, signal),
    staleTime: bought ? 0 : ELIGIBILITY_MS,
    retryOnMount: (query) => healsByItself(query.state.error),
    refetchInterval: (query) => {
      const { data, dataUpdateCount } = query.state;
      if (bought && data && !data.stamp && dataUpdateCount < BOUGHT_ANSWERS) return pollInterval(BOUGHT_MS, query);
      return data?.reason === "syncing" ? pollInterval(ELIGIBILITY_MS, query) : recheckFailed(query);
    },
  }, useAppQueryClient());
}

/**
 * The same box in its window, on a coin the viewer holds. Right after a buy (`bought`) the server may not have seen it
 * yet, so nothing it says stops the words: they can be written at once, and Post asks it again.
 */
export function WindowThesisWriter({ coinType, symbol, bought, onPosted }: Props & Readonly<{ bought: boolean; onPosted: () => void }>) {
  const stamp = useEligibility(coinType, bought).data?.stamp;
  return <Composer coinType={coinType} onPosted={onPosted} request={bought ? postBoughtThesis : undefined} shows={stamp ? showsOf(stamp) : ""} symbol={symbol} tall />;
}

function SignedInBox({ coinType, symbol }: Props) {
  const turn = useThesisTurn();
  const eligibility = useEligibility(coinType);
  // Once its retries ran out the box waits empty, through each recheck, rather than shimmer on.
  if (eligibility.isPending) return eligibility.isFetchedAfterMount ? <EmptyBox /> : <BoxSkeleton />;
  if (turn === undefined) return <BoxSkeleton />;
  const refusal = refusalOf(eligibility.data, eligibility.error);
  if (refusal) return <ClosedBox symbol={symbol}><Refusal reason={refusal} symbol={symbol} /></ClosedBox>;
  // An outage keeps the box's place while the read is asked again; a definite answer leaves the theses without one.
  if (!eligibility.data?.stamp) return healsByItself(eligibility.error) ? <EmptyBox /> : null;
  if (turn && !turn.open) return <ClosedBox symbol={symbol}><p className={styles.note} role="status">{`Your next thesis opens at ${localTime(turn.nextAtMs)}`}</p></ClosedBox>;
  return <Composer coinType={coinType} shows={showsOf(eligibility.data.stamp)} symbol={symbol} />;
}

/** What stops the viewer, or null when they may post or it could not be read. An account still to be set up has no callsign. */
function refusalOf(data: CoinThesisEligibility | undefined, error: Error | null): CoinThesisRefusal | null {
  if (data) return data.reason === "holds" || data.reason === "traded" ? null : data.reason;
  return error instanceof QueryRefusal && error.code === "account_required" ? "no_callsign" : null;
}

/** What people will see of the writer's position. Nobody sees an amount, and wallets kept private show nothing but that a post takes a holder or a past trader. */
function showsOf(stamp: CoinThesisStamp): string {
  return stamp.position === "shared" && stamp.balance_atoms !== "0" ? "Shows if you add or sell" : "Shows you hold or traded";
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
 * The thesis as it will be posted: who writes it and what it shows of them, over the words. What stops the words is on
 * Post; what stopped the post is on the line kept under them.
 */
function Composer({ coinType, shows, symbol, tall = false, request, onPosted }: Props & Readonly<{
  shows: string;
  /** In a window of its own. */
  tall?: boolean;
  request?: typeof postBoughtThesis;
  /** The box closes after a post: until it is gone it keeps the words. */
  onPosted?: () => void;
}>) {
  const form = useRef<HTMLFormElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const toast = useToast();
  const { text, setText, clear } = useThesisDraft(coinType);
  const { post, posting, sent } = useThesisPost(coinType, request);
  const position = useId();
  const checked = checkThesis(text);
  const posted = onPosted && sent;
  const settled = posting || posted !== undefined;

  async function submit() {
    if (!checked.text || settled) return;
    setFailure(null);
    const result = await post(checked.text);
    if (result.status === "ok") {
      clear(text);
      onPosted?.();
    } else if (result.status !== "error" || result.code !== VIEWER_LEFT) {
      const message = postFailureMessage(result, request !== undefined);
      // The writer closed the box or left the page meanwhile, or their turn is over and the window goes with it: the
      // words are kept, and this says they did not go out.
      const closes = onPosted !== undefined && result.code === "thesis_limit";
      if (form.current && !closes) setFailure(message);
      else toast(`Thesis not posted. ${message}`, { tone: "error", id: "thesis-post" });
    }
  }

  return (
    <form className={tall ? undefined : styles.box} aria-label="Post a thesis" ref={form} {...mainActionForm}>
      <ThesisCard open={tall} slim={!tall} head={tall ? <><Me /><span className={styles.shows} id={position}>{shows}</span></> : <MyFace />}>
        <ThesisField tall={tall} text={posted ?? text} onText={(next) => { setText(next); setFailure(null); }} label="Your thesis" placeholder={whyThis(symbol)}
          describedBy={position} note={tall ? undefined : <span className={styles.under} id={position}>{shows}</span>} disabled={settled} failure={failure} onSubmit={() => void submit()}
          action={<KitButton type="submit" size="lg" variant="primary" disabled={!checked.text} onClick={() => void submit()} status={posting ? "busy" : "idle"}>{postLabel(checked.problem)}</KitButton>} />
      </ThesisCard>
    </form>
  );
}

/** The question a thesis answers, in the field and on the box that can't take one yet. */
const whyThis = (symbol: string) => `Why $${symbol}?`;

function useMe() {
  const viewer = useSocialViewer();
  const account = useContext(SocialAccountContext)?.account;
  return { account, person: account ?? { callsign: viewer.callsign ?? "you" } };
}

function MyFace() {
  const { account, person } = useMe();
  return <div className={styles.me}><AvatarBall decorative name={personName(person)} src={account?.avatar_url} toneKey={person.callsign} /></div>;
}

/** The viewer as their theses show them. */
function Me() {
  const { account, person } = useMe();
  return (
    <div className={styles.me}>
      <MyFace />
      <ThesisCardTitle>{personName(person, "@")}</ThesisCardTitle>
      {account?.verified ? <VerifiedMark size="s" tip /> : null}
    </div>
  );
}

/** The box when there is nothing to write yet: what goes here, over the one thing to do or to know first. */
function ClosedBox({ symbol, children }: Readonly<{ symbol: string; children: ReactNode }>) {
  return (
    <div className={styles.box}>
      <ThesisCard slim head={<ThesisCardTitle>{whyThis(symbol)}</ThesisCardTitle>}><div className={styles.fix}>{children}</div></ThesisCard>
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
      <ThesisCard slim head={<SkeletonBox className={styles.face} round />}><SkeletonText>Why this coin?</SkeletonText></ThesisCard>
    </SkeletonRegion>
  );
}
