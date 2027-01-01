"use client";

import { rotateSession, sessionChanged } from "#web/lib/browser-session.ts";
import Link from "next/link";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { dropSignInDrafts, giveUpSignIn, SIGN_IN_DRAFT_EVENT } from "#web/components/social/sign-in-draft.ts";
import { redirect } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { shortAddress } from "@blast/core/lib/format.ts";

import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { DiagnosticCode, DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { GoogleLogo, HelmetMark, WalletIcon, XLogo } from "#web/components/blast-ui/Icons.tsx";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { SkeletonBox, SkeletonRegion } from "#web/components/blast-ui/Skeleton.tsx";
import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";
import { startPrivy, usePrivyLoginEvents, usePrivySession } from "#web/components/auth/privy-session.ts";
import { usePreparePrivyWalletPicker } from "#web/components/auth/privy-wallet-picker.ts";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { switchAccountSession, type AccountSession } from "#web/components/social/account-selection.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useWalletSession } from "#web/components/social/WalletSession.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";

import styles from "./SignIn.module.css";
import { suiWalletDisplayName } from "./wallet-sign-in-client.ts";
import { methodsDisabled, oauthErrorState, PRIVY_OAUTH_PROVIDERS, PRIVY_WALLET_LOGIN, SIGN_IN_ATTEMPT_STORAGE_KEY, SIGN_IN_IDLE, SIGN_IN_METHOD_LABELS, SIGN_IN_METHOD_NAMES, SOCIAL_SIGN_IN_METHODS, signInMessage, storedAttempt, waitingMethod, walletLoginErrorState, type PrivySignInMethod, type SignInMethod, type SignInState, type SuiSignInMethod } from "./sign-in-flow";

type SuiWalletSignerModule = typeof import("./sui-wallet-signer");
let suiWalletSignerModule: SuiWalletSignerModule | null = null;

/** The Sui wallet kit (dApp Kit, Slush, the node client): code only, loaded when a sign-in surface opens, not with every page. */
function loadSuiWalletSigner(): Promise<SuiWalletSignerModule> {
  return import("./sui-wallet-signer").then((module) => (suiWalletSignerModule = module));
}

type SuiWalletDiscovery = readonly SuiSignInMethod[] | "unavailable" | null;

function useSuiSignInWallets(active: boolean) {
  const [wallets, setWallets] = useState<SuiWalletDiscovery>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setWallets(null);
    setAttempt((previous) => previous + 1);
  }, []);
  useEffect(() => {
    if (!active) return;

    let current = true;
    let unsubscribe: (() => void) | undefined;
    void loadSuiWalletSigner().then((module) => {
      if (current) unsubscribe = module.subscribeSuiSignInWallets(setWallets);
    }).catch(() => {
      if (current) setWallets("unavailable");
    });
    return () => {
      current = false;
      unsubscribe?.();
    };
  }, [active, attempt]);
  return { wallets, retry };
}

const HEADING_ID = "blast-sign-in-title";
const SUI_WALLETS_UNAVAILABLE = "Sui wallets didn't load";
const SUI_WALLETS_VISIBLE = 4;
const METHOD_ICONS: Readonly<Record<PrivySignInMethod, () => ReactNode>> = {
  x: () => <XLogo />,
  google: () => <GoogleLogo />,
  wallet: () => <WalletIcon />,
};

/** The shared sign-in options for the sheet and the standalone page. */
export function SignInContent({
  state,
  walletAvailable,
  suiWallets = null,
  onRetryWallets,
  onMethod,
  onChooseAddress,
  unavailable = false,
  headingId = HEADING_ID,
}: Readonly<{
  state: SignInState;
  walletAvailable: boolean;
  suiWallets?: SuiWalletDiscovery;
  onRetryWallets?: () => void;
  onMethod?: (method: SignInMethod) => void;
  onChooseAddress?: (address: string) => void;
  /** No Privy session: the methods show but cannot start. */
  unavailable?: boolean;
  headingId?: string;
}>) {
  const waiting = waitingMethod(state);
  const disabled = unavailable || methodsDisabled(state);
  const message = signInMessage(state);

  if (state.status === "choose-address") {
    const name = suiWalletDisplayName(state.method.id, state.method.wallet.name);
    return (
      <>
        <SheetHeading id={headingId} title="Choose a wallet address" />
        <p className={styles.groupLabel}>Addresses shared by {name}</p>
        <div className={styles.methods}>
          {state.addresses.map((address) => (
            // The spoken name says what the button says; the full address is the title.
            <KitButton aria-label={`Use wallet address ${shortAddress(address, 10, 8)}`} key={address} onClick={() => onChooseAddress?.(address)} size="xl" title={address}>
              {shortAddress(address, 10, 8)}
            </KitButton>
          ))}
        </div>
        <p className={styles.groupLabel}>Missing an address? Share it with Blast in {name}, then reconnect.</p>
        <KitButton onClick={() => onMethod?.(state.method)} size="xl">Reconnect wallet</KitButton>
      </>
    );
  }

  const renderMethod = (method: SignInMethod) => {
    const suiWallet = typeof method !== "string";
    const id = suiWallet ? `sui:${method.id}` : method;
    const name = suiWallet ? suiWalletDisplayName(method.id, method.wallet.name) : SIGN_IN_METHOD_NAMES[method];
    const isWaiting = suiWallet ? typeof waiting === "object" && waiting?.id === method.id : waiting === method;
    const label = isWaiting ? `Waiting for ${name}` : suiWallet ? name : SIGN_IN_METHOD_LABELS[method];
    const accessibleLabel = suiWallet && !isWaiting ? `Sign in with ${name}` : label;
    const icon = suiWallet ? <SuiWalletIcon icon={method.wallet.icon} /> : METHOD_ICONS[method]();
    return (
      <KitButton
        aria-label={accessibleLabel}
        className={styles.method}
        data-sign-in-method={id}
        disabled={disabled}
        key={id}
        onClick={() => onMethod?.(method)}
        size="xl"
        status={isWaiting ? "busy" : "idle"}
        variant={method === "x" ? "ink" : "default"}
      >
        {isWaiting ? null : icon}
        <span className={styles.methodLabel}>{label}</span>
      </KitButton>
    );
  };

  return (
    <>
      <span aria-hidden="true" className={styles.mark}>
        <HelmetMark />
      </span>
      <SheetHeading id={headingId} title="Join Blast" />
      {unavailable ? <p className={styles.message} role="status">Sign-in is not available right now. You can keep reading as a visitor.</p> : null}
      <div className={styles.methods}>
        {SOCIAL_SIGN_IN_METHODS.map(renderMethod)}
        {walletAvailable ? (
          <SuiWalletOptions disabled={disabled} onRetry={onRetryWallets} renderMethod={renderMethod} wallets={suiWallets} />
        ) : null}
        {renderMethod("wallet")}
      </div>
      {message ? (
        <p className={styles.message} role={message.alert ? "alert" : "status"}>
          <DiagnosticText message={message.text} />
        </p>
      ) : null}
      <p className={styles.fine}>
        By continuing you agree to the <Link href="/terms">Terms</Link> and the <Link href="/privacy">Privacy Policy</Link>.
      </p>
    </>
  );
}

function SuiWalletOptions({ disabled, onRetry, renderMethod, wallets }: Readonly<{
  disabled: boolean;
  onRetry?: () => void;
  renderMethod: (method: SuiSignInMethod) => ReactNode;
  wallets: SuiWalletDiscovery;
}>) {
  const labelId = useId();
  const groupRef = useRef<HTMLDivElement>(null);
  // The Try again button leaves with the alert; keep focus in the group, as the link sheet does.
  function retry(): void {
    groupRef.current?.focus();
    onRetry?.();
  }

  return (
    <div aria-labelledby={labelId} className={styles.walletGroup} ref={groupRef} role="group" tabIndex={-1}>
      <p className={styles.groupLabel} id={labelId}>Sui wallets</p>
      <div className={styles.walletBody}>
      {wallets === null ? (
        <SkeletonRegion className={styles.walletMethods} label="Finding Sui wallets">
          {Array.from({ length: SUI_WALLETS_VISIBLE }, (_, index) => (
            <SkeletonBox className={styles.walletSkeleton} key={index} />
          ))}
        </SkeletonRegion>
      ) : wallets === "unavailable" ? (
        <EmptyState
          action={onRetry ? <KitButton disabled={disabled} onClick={retry} size="xs">Try again</KitButton> : null}
          compact
          role="alert"
          title={SUI_WALLETS_UNAVAILABLE}
        >
          <DiagnosticCode
            generic={SUI_WALLETS_UNAVAILABLE}
            message={diagnosticMessage(SUI_WALLETS_UNAVAILABLE, { code: "authentication_unavailable" })}
          />
        </EmptyState>
      ) : wallets.length === 0 ? (
        <EmptyState action={<KitButtonLink href="https://slush.app" rel="noopener noreferrer" size="xs" target="_blank">Get Slush</KitButtonLink>} compact role="status" title="Install a Sui wallet to sign in" />
      ) : (
        <SuiWalletList disabled={disabled} renderMethod={renderMethod} wallets={wallets} />
      )}
      </div>
    </div>
  );
}

function SuiWalletList({ disabled, renderMethod, wallets }: Readonly<{
  disabled: boolean;
  renderMethod: (method: SuiSignInMethod) => ReactNode;
  wallets: readonly SuiSignInMethod[];
}>) {
  const [expanded, setExpanded] = useState(false);
  const moreWalletsId = useId();
  return (
    <>
      <div className={styles.walletMethods}>{wallets.slice(0, SUI_WALLETS_VISIBLE).map(renderMethod)}</div>
      {wallets.length > SUI_WALLETS_VISIBLE ? (
        <>
          <DisclosureButton aria-controls={moreWalletsId} aria-expanded={expanded} disabled={disabled} onClick={() => setExpanded(!expanded)} size="lg" variant="ghost">
            {expanded ? "Show fewer Sui wallets" : "See all Sui wallets"}
          </DisclosureButton>
          <div hidden={!expanded} id={moreWalletsId}>
            <div className={styles.walletMethods}>{wallets.slice(SUI_WALLETS_VISIBLE).map(renderMethod)}</div>
          </div>
        </>
      ) : null}
    </>
  );
}

function SuiWalletIcon({ icon }: Readonly<{ icon: string }>) {
  if (!icon.startsWith("data:image/")) return <WalletIcon />;

  // Wallet Standard provides an inline image with no optimizable source URL.
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt="" aria-hidden="true" draggable={false} height={24} src={icon} width={24} />;
}

type SignInFlow = Readonly<{
  state: SignInState;
  walletAvailable: boolean;
  start: (method: SignInMethod) => void;
  chooseAddress: (address: string) => void;
  reset: () => void;
}>;

function readAttempt() {
  try {
    const saved = window.sessionStorage.getItem(SIGN_IN_ATTEMPT_STORAGE_KEY);
    const [savedMethod, intent] = saved?.split(":") ?? [];
    const method = storedAttempt(savedMethod ?? null);
    const switchToPrivy = intent === "switch";
    return method ? { method, switchToPrivy } : null;
  } catch {
    return null;
  }
}

function writeAttempt(method: ReturnType<typeof storedAttempt>, switchToPrivy = false): void {
  try {
    if (method) window.sessionStorage.setItem(SIGN_IN_ATTEMPT_STORAGE_KEY, switchToPrivy ? `${method}:switch` : method);
    else window.sessionStorage.removeItem(SIGN_IN_ATTEMPT_STORAGE_KEY);
  } catch {
    // Blocked storage only costs the cancel message after a redirect.
  }
}

async function newPrivyLogin(load: Parameters<typeof startPrivy>[0], selection: AccountSession | null) {
  const privy = await startPrivy(load);
  if (sessionChanged()) throw new Error("Session changed");
  if (selection === "wallet" && privy.authenticated) await privy.logout();
  return privy;
}

/**
 * Runs the methods against the one Privy session. X and Google use Privy's
 * OAuth without its modal: the page goes to the provider and comes back
 * signed in (Privy finishes the flow on return; `onReturn` hears how it
 * ended). A Sui wallet proves the address to the web app, which starts its own
 * session (`WalletSession.tsx`, OA-16; Privy is not involved). A signed-in viewer ends any attempt.
 */
function useSignInFlow(
  onReturn: (signedIn: boolean) => void,
): SignInFlow {
  const { load, logout } = usePrivySession();
  const viewer = useSocialViewer();
  const wallet = useWalletSession();
  const [state, setState] = useState<SignInState>(SIGN_IN_IDLE);
  const live = useRef({ onReturn });
  useEffect(() => {
    live.current = { onReturn };
  });

  const finish = useCallback((method: SignInMethod, target?: AccountSession) => {
    if (sessionChanged()) return;
    if (target) {
      if (!switchAccountSession(target)) {
        setState({ status: "failed", method });
        live.current.onReturn(false);
      }
      return;
    }
    wallet.keepAccount(typeof method === "string" ? "privy" : "wallet");
    rotateSession();
    setState(SIGN_IN_IDLE);
    live.current.onReturn(true);
  }, [wallet]);

  // An old SDK session is never proof of a new sign-in.
  function rejectResume(method: PrivySignInMethod, target?: AccountSession) {
    if (!target) return;
    if (!sessionChanged()) void logout().catch(() => undefined);
    setState({ status: "failed", method });
    live.current.onReturn(false);
  }

  // Only answer Privy wallet logins this sheet started.
  const walletLoginOpen = useRef(false);
  const attemptGeneration = useRef(0);
  // Closing the sheet, or starting again, ends the open attempt: a late signature must not sign in.
  const proofAttempt = useRef<AbortController | null>(null);
  // Answers the wallet's open question about which shared address signs in.
  const addressChoice = useRef<((address: string | null) => void) | null>(null);
  const answerAddress = useCallback((address: string | null) => {
    addressChoice.current?.(address);
    addressChoice.current = null;
  }, []);
  useEffect(() => () => {
    attemptGeneration.current += 1;
    proofAttempt.current?.abort();
    answerAddress(null);
  }, [answerAddress]);
  usePrivyLoginEvents((event) => {
    if (event.kind === "oauth" || event.kind === "oauth-error") {
      const attempt = readAttempt();
      writeAttempt(null);
      if (!attempt) {
        return;
      }
      const target = attempt.switchToPrivy ? "privy" : undefined;
      if (event.kind === "oauth-error") {
        setState(oauthErrorState(attempt.method, event.code));
        live.current.onReturn(false);
      } else if (event.wasAlreadyAuthenticated) {
        rejectResume(attempt.method, target);
      } else {
        finish(attempt.method, target);
      }
      return;
    }
    if (!walletLoginOpen.current) {
      return;
    }
    const target = wallet.selection === "wallet" ? "privy" : undefined;
    if (event.kind === "login-error") {
      walletLoginOpen.current = false;
      setState(walletLoginErrorState(event.code));
    } else if (event.wasAlreadyAuthenticated) {
      walletLoginOpen.current = false;
      rejectResume("wallet", target);
    } else if (event.loginMethod === "siwe" || event.loginMethod === "siws") {
      walletLoginOpen.current = false;
      finish("wallet", target);
    }
  });

  const failPrivyAttempt = useCallback((generation: number, state: SignInState) => {
    if (generation === attemptGeneration.current) {
      writeAttempt(null);
      // The page was not left, so its forms still hold what they saved.
      dropSignInDrafts();
      setState(state);
    }
  }, []);

  const start = useCallback(
    (method: SignInMethod) => {
      const generation = ++attemptGeneration.current;
      proofAttempt.current?.abort();
      answerAddress(null);
      setState({ status: "waiting", method });
      void (async () => {
        if (typeof method !== "string") {
          // Sui wallets use the app's own session (OA-16): no Privy step.
          // Discovery loads the module before showing a wallet so its popup can open on the click.
          const signers = suiWalletSignerModule;
          const choose = (addresses: readonly string[]) => new Promise<string | null>((resolve) => {
            if (generation !== attemptGeneration.current) return resolve(null);
            addressChoice.current = resolve;
            setState({ status: "choose-address", method, addresses });
          });
          const proof = new AbortController();
          proofAttempt.current = proof;
          const result = signers ? await wallet.signIn(signers.suiWalletSigner(method.wallet, choose), proof.signal) : "failed";
          const target = wallet.selection === "privy" ? "wallet" : undefined;
          // A proof the server accepted before the sheet closed did sign in. It never switches a live account, though.
          if (generation !== attemptGeneration.current && (result !== "signed-in" || target)) {
            return;
          }
          if (result === "signed-in") {
            finish(method, target);
          } else {
            setState({ status: result, method });
          }
          return;
        }
        // Privy's SDK loads with the first sign-in; the pressed method waits up to 15 s for it to start.
        let privy;
        try {
          privy = await newPrivyLogin(load, wallet.selection);
        } catch {
          failPrivyAttempt(generation, { status: "stalled" });
          return;
        }
        if (generation !== attemptGeneration.current) {
          return;
        }
        if (method === "wallet") {
          walletLoginOpen.current = true;
          privy.login({ ...PRIVY_WALLET_LOGIN, loginMethods: [...PRIVY_WALLET_LOGIN.loginMethods] });
          return;
        }
        document.dispatchEvent(new Event(SIGN_IN_DRAFT_EVENT));
        writeAttempt(method, wallet.selection === "wallet");
        try {
          await privy.initOAuth({ provider: PRIVY_OAUTH_PROVIDERS[method] });
        } catch {
          failPrivyAttempt(generation, { status: "failed", method });
        }
      })();
    },
    [answerAddress, failPrivyAttempt, finish, load, wallet],
  );

  const chooseAddress = (address: string) => {
    if (state.status === "choose-address") setState({ status: "waiting", method: state.method });
    answerAddress(address);
  };

  const reset = useCallback(() => {
    attemptGeneration.current += 1;
    proofAttempt.current?.abort();
    answerAddress(null);
    walletLoginOpen.current = false;
    writeAttempt(null);
    setState(SIGN_IN_IDLE);
  }, [answerAddress]);

  // A signed-in viewer has nothing left to wait for.
  return { state: viewer.signedIn ? SIGN_IN_IDLE : state, walletAvailable: wallet.available, start, chooseAddress, reset };
}

/**
 * The sign-in sheet over the current page, the shell's `openSignIn` action
 * (the rail and top-bar "Sign in" and every gated action). On success it
 * closes, the page reads as signed in, and "Welcome back, <first name>"
 * shows. Needs the Privy session;
 * without it the shell's "Sign in" stays a link to `/sign-in`.
 */
export function SignInSheet() {
  return usePrivySessionMounted() ? <PrivySignInSheet /> : null;
}

function PrivySignInSheet() {
  const viewer = useSocialViewer();
  const [requested, setRequested] = useState(false);
  const open = requested && !viewer.signedIn;
  usePreparePrivyWalletPicker(open);
  const flow = useSignInFlow(signedIn => setRequested(!signedIn));
  const showWallets = flow.walletAvailable;
  const suiWallets = useSuiSignInWallets(open && showWallets);
  const { reset } = flow;

  useShellAction("openSignIn", () => {
    if (viewer.signedIn) return;
    reset();
    setRequested(true);
  });
  function close() {
    reset();
    setRequested(false);
    giveUpSignIn();
  }

  return (
    <Sheet
      initialFocus={() => document.getElementById(HEADING_ID)?.closest('[role="dialog"]')?.querySelector<HTMLElement>("[data-sign-in-method]") ?? null}
      labelledBy={HEADING_ID}
      onRequestClose={close}
      open={open}
    >
      <SheetClose onClick={close} />
      <SignInContent
        onMethod={flow.start}
        onChooseAddress={flow.chooseAddress}
        onRetryWallets={suiWallets.retry}
        state={flow.state}
        suiWallets={suiWallets.wallets}
        walletAvailable={showWallets}
      />
    </Sheet>
  );
}

/**
 * `/sign-in`, the fallback for deep links and no-JS: the same content as a
 * card in the page. Once signed in (or if already) it goes to `returnTo`, an
 * allowlisted path (`signInReturnPath`).
 */
export function SignInCard({ returnTo }: Readonly<{ returnTo: string }>) {
  const mounted = usePrivySessionMounted();
  return (
    <div className={styles.page}>
      <section aria-labelledby="blast-sign-in-page-title" className={styles.card}>
        {mounted ? (
          <PrivySignInCard returnTo={returnTo} />
        ) : (
          <SignInContent headingId="blast-sign-in-page-title" state={SIGN_IN_IDLE} unavailable walletAvailable={false} />
        )}
      </section>
      <div className={styles.back}>
        <PageBack parent={{ href: returnTo, label: "Back" }} fixedParent />
      </div>
    </div>
  );
}

function PrivySignInCard({ returnTo }: Readonly<{ returnTo: string }>) {
  const viewer = useSocialViewer();
  usePreparePrivyWalletPicker(!viewer.signedIn);
  const flow = useSignInFlow(() => undefined);
  const suiWallets = useSuiSignInWallets(!viewer.signedIn && flow.walletAvailable);
  // react-doctor-disable-next-line react-doctor/clickjacking-redirect-risk -- The page passes only signInReturnPath-allowlisted local paths; CSP forbids framing.
  if (viewer.signedIn) redirect(returnTo);
  return (
    <SignInContent
      headingId="blast-sign-in-page-title"
      onMethod={flow.start}
        onChooseAddress={flow.chooseAddress}
      state={flow.state}
      onRetryWallets={suiWallets.retry}
      suiWallets={suiWallets.wallets}
      walletAvailable={flow.walletAvailable}
    />
  );
}
