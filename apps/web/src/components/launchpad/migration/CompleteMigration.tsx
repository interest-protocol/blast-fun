"use client";

import { SkeletonLine, SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { MainAction, type MainActionProps } from "#web/components/blast-ui/kit/MainAction.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { StatusText } from "../primitives/StatusText";
import type { FactChange, FreshReview, SignerKind } from "../transaction/action-machine";
import { useLaunchpadSigners } from "../transaction/LaunchpadSignerProvider";
import type { LaunchpadChain } from "../transaction/preflight";
import styles from "./Migration.module.css";
import { createMigrationFlow, type MigrationCompletion, type MigrationDiagnostic, type MigrationFlow, type MigrationFlowState } from "./migration-flow";
import { useCaptureSignerToast } from "../transaction/use-capture-signer-toast";

type Controls = Pick<
  MigrationFlow,
  "submit" | "chooseSigner" | "cancel" | "approve" | "recheck" | "acknowledge" | "checkAgain"
>;

const SIGNER_LABEL: Readonly<Record<SignerKind, string>> = { privy: "Continue with Blast wallet", wallet: "Connect Sui wallet" };

function Intro({ venue }: Readonly<{ venue: string }>) {
  return <div className={styles.intro}><span>Migration venue</span><DexIdentity venue={venue} size={20} /></div>;
}

function Caution({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <p className={styles.message}>
      <StatusText tone="caution">{children}</StatusText>
    </p>
  );
}

function TransactionNote({ digest, explorerUrl }: Readonly<{ digest: string | null; explorerUrl: string | null }>) {
  if (!digest) return null;
  return (
    <p className={styles.note}>
      Transaction <code className={styles.digest}>{digest}</code>
      {explorerUrl ? (
        <>
          {" "}
          <a className={styles.link} href={explorerUrl} rel="noreferrer" target="_blank">
            View on the explorer
          </a>
        </>
      ) : null}
    </p>
  );
}

/** What fresh reconciliation says about the launch after a block or failure. */
function SettlementNote({ state, controls }: Readonly<{ state: MigrationFlowState; controls: Controls }>) {
  const { settlement } = state;
  switch (settlement.status) {
    case "checking":
      return (
        <p className={styles.note} role="status">
          <SkeletonLine label="Reading the launch from Sui to see whether it has migrated" status={false} />
        </p>
      );
    case "still-ready":
      return <p className={styles.message}>{settlement.message}</p>;
    case "unverified":
      return (
        <>
          <Caution>{settlement.message}</Caution>
          <KitButton block onClick={controls.checkAgain}>Check again</KitButton>
        </>
      );
    default:
      return null;
  }
}

/** The review stays on screen while it is checked once more and signed. */
function Review({ review, changes = [] }: Readonly<{ review: FreshReview; changes?: readonly FactChange[] }>) {
  return (
    <>
      {changes.length > 0 ? (
        <div className={styles.message} role="alert">
          <StatusText tone="caution">The on-chain state changed. Check the new review before you approve.</StatusText>
          <ul className={styles.details}>
            {changes.map((change) => (
              <li key={change.key}>
                {change.label}: {change.before ?? "none"} → {change.after ?? "none"}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <Facts facts={review.facts} />
    </>
  );
}

function Blocked({ block }: Readonly<{ block: Extract<MigrationFlowState["action"], { phase: "blocked" }>["block"] }>) {
  return (
    <>
      <Caution>{block.message}</Caution>
      {block.details.length > 0 ? (
        <ul className={styles.details}>
          {block.details.map((detail) => (
            <li key={detail}>{detail}</li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function Unsettled({ action }: Readonly<{ action: Extract<MigrationFlowState["action"], { phase: "ambiguous" }> }>) {
  return (
    <>
      <Caution>{action.message}</Caution>
      <p className={styles.note}>
        Transaction <code className={styles.digest}>{action.digest}</code>{" "}
        {action.reason === "evidence-missing"
          ? "completed without migrating the launch."
          : "will not be signed or sent again automatically. No other migration can start here until Sui settles it."}
      </p>
    </>
  );
}

/** What each step tells above the button. */
function Step({ state, venue, signerKinds, controls }: Readonly<{ state: MigrationFlowState; venue: string; signerKinds: readonly SignerKind[]; controls: Controls }>) {
  const { action } = state;
  switch (action.phase) {
    case "editing":
      return action.notice ? <Caution>{action.notice.message}</Caution> : null;
    case "choosing-signer":
      return (
        <div className={styles.actions}>
          {signerKinds.map((kind) => (
            <KitButton block key={kind} onClick={() => controls.chooseSigner(kind)}>
              {SIGNER_LABEL[kind]}
            </KitButton>
          ))}
        </div>
      );
    case "preflighting":
      return action.purpose === "approval" ? <Review review={action.review} /> : <ReviewSkeleton venue={venue} />;
    case "blocked":
      return (
        <>
          <Blocked block={action.block} />
          <SettlementNote state={state} controls={controls} />
        </>
      );
    case "review":
      return <Review review={action.review} changes={action.changes} />;
    case "signing":
      return <Review review={action.review} />;
    case "rejected":
      return <p className={styles.message}>{action.message}</p>;
    case "reconciling":
      return (
        <p className={styles.note}>
          Confirming transaction <code className={styles.digest}>{action.digest}</code> on Sui.
        </p>
      );
    case "failed":
      return (
        <>
          <Caution>{action.message}</Caution>
          <TransactionNote digest={action.digest} explorerUrl={action.explorerUrl} />
          <SettlementNote state={state} controls={controls} />
        </>
      );
    case "ambiguous":
      return <Unsettled action={action} />;
    // Completion shows only from the settlement; a succeeded action without one is still confirming.
    case "connecting":
    case "succeeded":
      return null;
  }
}

/** What the card's one button says and does at each step; null where the trader picks a wallet instead. */
function mainActionOf({ action, settlement }: MigrationFlowState, controls: Controls): MainActionProps | null {
  const approve = { verb: "Approve and sign", onPress() {} };
  switch (action.phase) {
    case "editing":
      return { verb: "Complete migration", onPress: controls.submit };
    case "choosing-signer":
      return null;
    case "connecting":
      return { ...approve, working: "Connecting wallet…" };
    case "preflighting":
      return action.purpose === "review" ? { ...approve, waiting: true } : { ...approve, working: "Migrating…" };
    case "review":
      return {
        verb: action.changes.length > 0 ? "Approve the updated review" : "Approve and sign",
        onPress: () => controls.approve(action.review.id),
        terms: action.review.id,
      };
    case "signing":
      return { ...approve, working: action.review.signer.kind === "wallet" ? "Confirm in your wallet…" : "Migrating…" };
    case "reconciling":
    case "succeeded":
      return { ...approve, working: "Confirming on Sui…" };
    case "blocked":
    case "rejected":
    case "failed":
      // While the launch is read again, a new attempt waits for the answer.
      return { verb: "Review again", onPress: controls.submit, waiting: settlement.status === "checking" };
    case "ambiguous":
      return { verb: "Check again", onPress: controls.recheck };
  }
}

/** The way out under the button. It keeps its place, off, while a review is read, checked and signed. */
function SecondAction({ action, controls }: Readonly<{ action: MigrationFlowState["action"]; controls: Controls }>) {
  switch (action.phase) {
    case "choosing-signer":
    case "connecting":
    case "blocked":
    case "review":
      return <KitButton block onClick={controls.cancel}>Cancel</KitButton>;
    case "preflighting":
    case "signing":
      return <KitButton block disabled>Cancel</KitButton>;
    case "ambiguous":
      // Only a settled transaction may be left: an unresolved one could still migrate the launch.
      return action.reason === "evidence-missing" ? <KitButton block onClick={controls.acknowledge}>Back</KitButton> : null;
    default:
      return null;
  }
}

/** What became of this wallet's own attempt when another one migrated the launch. */
function ownAttempt(action: MigrationFlowState["action"]): string {
  if (action.phase === "failed" && action.stage === "execution") return "Your transaction failed. Only the network fee was spent.";
  if (action.phase === "ambiguous") return "Your transaction completed without migrating the launch. Only the network fee was spent.";
  return "Nothing was submitted from your wallet.";
}

function Completed({ completion, action }: Readonly<{ completion: MigrationCompletion; action: MigrationFlowState["action"] }>) {
  if (completion.by === "you") {
    return (
      <>
        <div className={styles.confirmation}>
          <p className={styles.message} role="status">
            <StatusText tone="up">Migration complete. Sui recorded the launch&apos;s Migrated event.</StatusText>
          </p>
          {completion.digest && completion.explorerUrl ? <TransactionLink href={completion.explorerUrl} /> : null}
        </div>
        <TransactionNote digest={completion.digest} explorerUrl={null} />
      </>
    );
  }
  return (
    <>
      <p className={styles.message} role="status">
        <StatusText tone="flat">Already migrated.</StatusText>
      </p>
      <p className={styles.note}>{ownAttempt(action)}</p>
    </>
  );
}

/** The migration action's view of one flow state. Presentational; `controls` drive the flow. */
export function MigrationPanel({
  state,
  venue,
  signerKinds,
  controls,
}: Readonly<{ state: MigrationFlowState; venue: string; signerKinds: readonly SignerKind[]; controls: Controls }>) {
  const { action, settlement } = state;
  const completed = settlement.status === "completed" ? settlement : null;
  const main = completed ? null : mainActionOf(state, controls);
  return (
    <section className={styles.migration} aria-label="Complete migration" data-phase={action.phase}>
      <Intro venue={venue} />
      {/* While Sui confirms, the button already says so. */}
      <div aria-live={action.phase === "reconciling" ? "off" : "polite"} className={styles.step}>
        {completed ? (
          <Completed completion={completed} action={action} />
        ) : (
          <Step state={state} venue={venue} signerKinds={signerKinds} controls={controls} />
        )}
      </div>
      {completed ? null : (
        <div className={styles.actions}>
          {main ? <MainAction {...main} /> : null}
          <SecondAction action={action} controls={controls} />
        </div>
      )}
    </section>
  );
}

/** The action while this app cannot sign at all: the button stays and says so. */
export function MigrationUnavailable({ venue }: Readonly<{ venue: string }>) {
  return (
    <section className={styles.migration} aria-label="Complete migration">
      <Intro venue={venue} />
      <MainAction verb="Complete migration" block={{ reason: "Migration isn’t open here yet" }} onPress={() => {}} />
    </section>
  );
}

/**
 * The public Complete migration action for one launch: any connected wallet,
 * a fresh preflight, one signature, and completion only from Sui's Migrated
 * evidence. `chain` is fixed for the component's lifetime.
 */
export function CompleteMigration({
  launchId,
  venue,
  chain,
  report,
  onCompleted,
}: Readonly<{
  launchId: string;
  venue: string;
  chain: LaunchpadChain;
  report?: (diagnostic: MigrationDiagnostic) => void;
  onCompleted?: (completion: MigrationCompletion) => void;
}>) {
  const signers = useLaunchpadSigners();
  const captureToast = useCaptureSignerToast(signers);
  const [flow] = useState(() => createMigrationFlow({
    chain,
    signers,
    launchId,
    venue,
    report,
    captureConfirmation(signer) {
      const show = captureToast(signer);
      return (completion) => show("Migration complete", {
        id: `migration:${completion.digest}`,
        href: completion.explorerUrl ?? undefined,
        transaction: { digest: completion.digest, status: "confirmed" },
      });
    },
  }));
  useEffect(() => (onCompleted ? flow.onCompleted(onCompleted) : undefined), [flow, onCompleted]);
  const state = useSyncExternalStore(flow.subscribe, flow.getState, flow.getState);
  return <MigrationPanel state={state} venue={venue} signerKinds={signers.kinds} controls={flow} />;
}

/** The review's facts, the same boxes while they are read and once they are there. */
function Facts({ facts }: Readonly<{ facts: readonly Readonly<{ key: string; label: ReactNode; value: ReactNode }>[] }>) {
  return (
    <dl className={styles.facts}>
      {facts.map((fact) => (
        <div key={fact.key} className={styles.fact}>
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The facts every review starts with, then those `migration-adapter` adds at each venue, at the length of their real values. Never read. */
const PENDING_START = [
  ["Network", "Sui mainnet"],
  ["Signing wallet", "Blast wallet 0x12…3456"],
  ["Blast deployment", "0123456789ab"],
] as const;

const PENDING_FACTS = {
  cetus: [
    ...PENDING_START,
    ["Launch", "Migration ready, read from Sui now"],
    ["Recorded route", "Cetus CLMM, tick spacing 200, fee rate 10000"],
    ["Creates", "New Cetus pool COIN / SUI (COIN is coin A)"],
    ["Liquidity", "The launch's full-range position, burned through Cetus LP Burn"],
    ["You pay", "Network fee only"],
  ],
  bluefin: [
    ...PENDING_START,
    ["Launch", "Migration ready, read from Sui now"],
    ["Recorded route", "Bluefin Spot, tick spacing 200, fee rate 10000"],
    ["Creates", "New Bluefin pool COIN / SUI"],
    ["Liquidity", "The launch's full-range position, held by its vault with no withdrawal"],
    ["Bluefin pool-creation fee", "5 SUI (5000000000 MIST), paid by you to Bluefin"],
    ["You pay", "5 SUI pool-creation fee plus the network fee"],
    ["Pool role", "Your wallet becomes the new pool's manager (its reward emissions only)"],
  ],
} as const;

function ReviewSkeleton({ venue }: Readonly<{ venue: string }>) {
  const facts = PENDING_FACTS[venue.toLowerCase().includes("cetus") ? "cetus" : "bluefin"];
  return (
    <SkeletonRegion label="Checking the migration on Sui">
      <div aria-hidden="true" className={styles.reviewPending}>
        <Facts facts={facts.map(([label, value]) => ({ key: label, label: <SkeletonText>{label}</SkeletonText>, value: <SkeletonText>{value}</SkeletonText> }))} />
      </div>
    </SkeletonRegion>
  );
}
