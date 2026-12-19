"use client";

import { useId, useState, type MouseEvent } from "react";
import clsx from "clsx";
import { useMutation, useQuery } from "@tanstack/react-query";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { COIN_THESES_PER_ACCOUNT_DAY, type CoinThesis, type CoinThesisEligibility, type CoinThesisRefusal } from "@blast/core/web/contracts/coin-theses.ts";
import { WHY_MAX_CODE_POINTS, validateWhy, whyLength } from "@blast/core/modules/social/whys/validate.ts";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { SETTINGS_PATH } from "#web/components/blast-ui/nav.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { PositionFigures } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";
import { TextArea } from "#web/components/blast-ui/kit/FormFields.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { fetchThesisEligibility, postCoinThesis } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { WHY_TEXT_MESSAGES } from "#web/components/social/post/why-client.ts";
import type { ApiResult } from "#web/components/social/social-api.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { isEnterSubmit } from "#web/lib/ime-enter.ts";
import { QueryRefusal, healsByItself, recheckFailed } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSignInGate, useSocialViewer } from "../SignInGate.tsx";
import { positionOf, refusalCopy, stampFigures, type ThesisPosition } from "./thesis-stamp.ts";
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
  if (!viewer.signedIn) return <div className={styles.box}><KitButtonLink className={styles.gate} href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} size="lg">Sign in to post</KitButtonLink></div>;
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
  if (refusal) return <div className={styles.box}><Refusal reason={refusal} symbol={symbol} /></div>;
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
  if (reason === "no_callsign") return <KitButtonLink className={styles.gate} href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} size="lg">{copy}</KitButtonLink>;
  if (reason === "no_wallet") {
    const linkWallet = (event: MouseEvent) => { if (run("openWalletLink")) event.preventDefault(); };
    return <KitButtonLink className={styles.gate} href={SETTINGS_PATH} onClick={linkWallet} prefetch={false} size="lg">{copy}</KitButtonLink>;
  }
  return <p className={styles.note} role="status">{copy}</p>;
}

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
  const { amountsHidden } = useShellPrefs();
  const [failure, setFailure] = useState<string | null>(null);
  const client = useAppQueryClient();
  const write = useMutation({
    mutationFn: post,
    onSuccess: (result) => { if (result.status === "ok") void client.invalidateQueries({ queryKey: queryKeys.home.coinTheses(coinType) }); },
  }, client);
  const hint = useId();
  const disclosure = useId();
  const checked = text.trim() === "" ? null : validateWhy(text);
  const problem = checked && !checked.ok ? WHY_TEXT_MESSAGES[checked.code] : null;

  async function submit() {
    if (!checked?.ok || write.isPending) return;
    setFailure(null);
    const result = await write.mutateAsync(checked.text).catch(() => ({ status: "error" }) as const);
    if (result.status === "ok" || (result.status === "refused" && (result.code === "not_eligible" || result.code === "position_syncing"))) onAnswered();
    if (result.status === "ok") return onPosted(result.body);
    setFailure(postFailureMessage(result));
  }

  return (
    <form className={styles.box} aria-label="Post a thesis" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <div className={styles.row}>
        <TextArea aria-describedby={`${hint} ${disclosure}`} aria-invalid={problem || failure ? true : undefined} aria-label="Your thesis" className={clsx(toolbar.field, styles.field)}
          disabled={write.isPending} maxLength={WHY_MAX_CODE_POINTS * 4} placeholder={`Your thesis on $${symbol}`} resize="none" rows={1} value={text}
          onChange={(event) => { onText(event.target.value); setFailure(null); }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (isEnterSubmit(event)) void submit();
          }} />
        <KitButton type="submit" size="lg" variant="primary" disabled={!checked?.ok} status={write.isPending ? "busy" : "idle"}>Post</KitButton>
      </div>
      <div>
        <p className={styles.hint} aria-live="polite" data-problem={problem ? "" : undefined} id={hint}>
          <span>{problem ?? <PostingAs hidden={amountsHidden} position={position} />}</span>
          {text ? <Counter text={text} /> : null}
        </p>
        {/* Post stays pressable after a failure, so what it will carry stays above it. */}
        <p className={clsx(styles.hint, styles.disclosure)} data-problem={failure ? "" : undefined} id={disclosure}>
          <span aria-live="polite">{failure ? <DiagnosticText message={failure} /> : null}</span>
          {failure ? null : DISCLOSURE}
        </p>
      </div>
    </form>
  );
}

function Counter({ text }: Readonly<{ text: string }>) {
  return <span className={styles.counter} aria-live="off">{whyLength(text.normalize("NFC").trim())}/{WHY_MAX_CODE_POINTS}</span>;
}

/** What any post tells other people, private position or not. */
const DISCLOSURE = "Posting shows that you hold or have traded this coin.";

/** The position the thesis will carry for good, before it is posted. */
function PostingAs({ position, hidden }: Readonly<{ position: ThesisPosition; hidden: boolean }>) {
  if (position.kind === "private") return <>Your position stays private.</>;
  if (position.kind === "none") return <>Posting as <b>No position{position.traded ? " · Traded before" : null}</b></>;
  return <>Posting as <b>Held {hidden ? HIDDEN_AMOUNT : <PositionFigures figures={stampFigures(position)} inline />}</b></>;
}

/** The box's place with nothing in it, so the theses under it stay put. */
function EmptyBox() {
  return <div className={styles.box} />;
}

/** The box at its own size while the session or the position is read. */
function BoxSkeleton() {
  return (
    <SkeletonRegion className={styles.box} label="Checking your position">
      <div aria-hidden="true" className={styles.row}><span className={styles.fieldSkeleton} /></div>
      <div aria-hidden="true">
        <p className={styles.hint}><SkeletonText>Posting as Held 1.2% · $4.3K</SkeletonText></p>
        <p className={styles.hint}><SkeletonText>{DISCLOSURE}</SkeletonText></p>
      </div>
    </SkeletonRegion>
  );
}

/** The refusals a viewer can meet here, each short enough for one line on a 360px phone. */
const POST_REFUSALS: ReadonlyMap<string, string> = new Map([
  ["position_syncing", "Your wallets are still syncing."],
  ["not_eligible", "Only holders and past traders can post."],
  ["thesis_limit", `You can post ${COIN_THESES_PER_ACCOUNT_DAY} theses a day here.`],
  ["coin_busy", "Too many theses. Try again soon."],
  ["not_found", "This coin no longer takes theses."],
  ["blocked_term", "Your thesis has a word that isn’t allowed."],
  ["rate_limited", "Too many requests. Try again later."],
  ["unauthorized", "Sign in again to post."],
  ...Object.entries(WHY_TEXT_MESSAGES),
]);

/** The words for a refused or failed post; one nobody expected comes with its code, on the same line. */
function postFailureMessage(result: Exclude<ApiResult<unknown>, { status: "ok" }>): string {
  const known = result.status === "refused" ? POST_REFUSALS.get(result.code) : undefined;
  return known ?? diagnosticMessage(result.status === "refused" || result.httpStatus ? "Couldn’t post. Try again." : "Couldn’t connect. Try again.", result);
}
