"use client";

import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { compareExact, exactDecimal } from "@blast/core/web/exact-amount.ts";
import { atomsGrouped, shortCoinType } from "@blast/core/web/format.ts";
import { useEffect, useRef, useState } from "react";
import { useDevicePrefs } from "./device-prefs.ts";
import { OwnAmount } from "./use-shell-prefs.ts";
import { FieldGroup, FieldInput } from "./kit/Field.tsx";
import { MainAction } from "./kit/MainAction.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { CopyAddress } from "./CopyAddress.tsx";
import { DiagnosticText } from "./DiagnosticText.tsx";
import { HelmetMark, TelegramIcon } from "./Icons.tsx";
import { PageHeader } from "./PageHeader.tsx";
import { SkeletonBox, SkeletonRegion } from "./Skeleton.tsx";
import { KitButton, KitButtonLink } from "./kit/KitButton.tsx";
import styles from "./TelegramPanel.module.css";

export type TelegramStep = "loading" | "signin" | "consent" | "pending" | "unconfirmed" | "cancel" | "linked" | "retry" | "missing";

const copy = {
  loading: ["Blast on Telegram", "", ""],
  signin: ["Blast on Telegram", "Get alerts, check your SUI balance and chat with AI. Sign in with your existing Blast account.", "Sign in to Blast"],
  consent: ["Connect your private chat?", "Allow wallet balance checks and alerts. AI chat uses your Blast account credits. With this link alone, Telegram can’t trade or transfer funds.", "Continue to Telegram"],
  pending: ["Connect Telegram", "Check the bot name and tap Start. Enter the code from your own private chat within five minutes.", ""],
  unconfirmed: ["Connection unconfirmed", "Telegram may already be connected. Check the status before trying again.", "Check status"],
  cancel: ["Cancel Telegram link", "Checking whether this wallet is still connected.", "Retry cancellation"],
  linked: ["Telegram connected", "Send /balance in your private chat. Disconnect to stop alerts and AI chat.", "Disconnect"],
  retry: ["Connection unavailable", "", "Check connection"],
  missing: ["Blast wallet required", "Sign in to Blast with an account that already has a Sui wallet.", ""],
} as const;

export type RecoveryState = "opening" | "failed" | "closed";
export type WalletAction = "create" | "refresh" | "deposit";

type LinkedAccount = Readonly<{
  telegramId: string;
  wallet: { address: string; balanceMist: string | null; depositEnabled: boolean } | null;
}>;

type Quote = Readonly<{
  coinType: string;
  symbol: string;
  amount: string;
  output: string;
  minimum: string;
  fee: string;
  gasBudgetMist: string;
  slippageBps: number;
}>;

export type BuyView =
  | { phase: "idle" | "loading" | "unavailable" | "expired" | "refused" | "stale" }
  | { phase: "review" | "signing"; quote: Quote; address: string; expiresLabel: string }
  | { phase: "submitting" | "checking" | "confirmed" | "submitted" | "failed" | "unknown"; digest: string; checkFailed?: boolean };

type OwnerBuyControls = Readonly<{
  view: BuyView;
  onOpen(): void;
  onConfirm(click: MouseEvent): void;
  onCheckReceipt(): void;
  onDismiss(): void;
}>;

type AutoControls = Readonly<{
  approval?: string;
  terms?: Readonly<{
    maxAmount: string;
    maxFeeBps: number;
    slippageBps: number;
    gasBudgetMist: string;
    repeat?: true;
  }>;
  coinType: string;
  address: string;
  expiresAtMs: number | null;
  enabled: boolean;
  revokeOnly?: boolean;
  onChange?(click: MouseEvent): void;
  onRefresh?(): void;
}>;

export type TelegramPanelProps = Readonly<{
  offlineAuto?: AutoControls;
  signer?: "pending" | "uncertain" | "removed";
  ownerBuy?: OwnerBuyControls;
  account?: LinkedAccount;
  disconnected?: boolean;
  telegramId?: string;
  recovery?: RecoveryState;
  onRecover?: () => void;
  walletAction?: WalletAction;
  showDeposit?: boolean;
  onWalletAction?: (action: WalletAction) => void;
  step: TelegramStep;
  address?: string;
  botUsername?: string;
  chatHref?: string;
  busy?: boolean;
  error?: string;
  onAction?: (code?: string) => void;
  onCancel?: () => void;
}>;

/** Private Telegram pairing and optional owner controls for a separate AI wallet. */
export function TelegramPanel(props: TelegramPanelProps) {
  const { step, address, botUsername, error, account } = props;
  const [title, description] = copy[step];
  return (
    <main className={styles.page} data-kit="">
      <section className={styles.panel} aria-labelledby="telegram-title">
        <div className={styles.identity}>
          <HelmetMark className={styles.mark} />
          <span className={styles.dots} aria-hidden="true">···</span>
          <TelegramIcon className={styles.plane} />
        </div>
        <div aria-live="polite">
          <PageHeader titleId="telegram-title" title={title} />
          {step === "loading" && <SkeletonRegion label="Checking your account" className={styles.pending}>
            <SkeletonBox className={styles.line} />
            <SkeletonBox className={styles.line} />
          </SkeletonRegion>}
          {description ? <p>{description}</p> : null}
          <MainWallet step={step} address={address} botUsername={botUsername} telegramId={props.telegramId} />
          <ConnectionNote {...props} />
        </div>
        {error ? <div role="alert" className={styles.error}><DiagnosticText message={error} /></div> : null}
        <ConnectionActions {...props} />
        {step === "linked" && account ? (
          <AIWallet key={account.telegramId} {...props} account={account} />
        ) : null}
        {props.signer === "removed" ? <p className={styles.help} role="status">Auto is off. Your AI wallet is still yours.</p> : null}
        {props.offlineAuto ? (
          <AutoSwap key={props.offlineAuto.approval ?? props.offlineAuto.expiresAtMs} {...props.offlineAuto} busy={props.busy} signer={props.signer} />
        ) : null}
        <OwnerRecovery {...props} />
      </section>
    </main>
  );
}

function connectionBusy({ step, busy, walletAction, recovery, ownerBuy, signer }: TelegramPanelProps) {
  const phase = ownerBuy?.view.phase;
  const disconnectAvailable = step === "linked" && signer === "pending";
  const disabled = !!walletAction || recovery === "opening" ||
    phase === "loading" || phase === "signing" || phase === "submitting" || phase === "checking";
  return { disabled, loading: !!busy && !disabled && !disconnectAvailable };
}

function ConnectionActions(props: TelegramPanelProps) {
  const { step, chatHref, busy, onAction, onCancel } = props;
  const action = copy[step][2];
  return (
    <div className={styles.actions}>
      {step === "loading" && <SkeletonBox className={styles.pendingAction} />}
      {chatHref ? (
        <KitButtonLink href={chatHref} prefetch={false} target="_blank" rel="noopener noreferrer" size="xl" variant={step === "pending" ? "default" : "primary"} block>
          Open Telegram
        </KitButtonLink>
      ) : null}
      {action ? (
        <KitButton
          variant={chatHref ? "default" : "primary"} block size="xl"
          {...connectionBusy(props)} loadingLabel="Please wait" onClick={() => onAction?.()}
        >{action}</KitButton>
      ) : null}
      {step === "pending" ? <CodeEntry busy={busy} onAction={onAction} /> : null}
      {step === "pending" || step === "unconfirmed" ? (
        <KitButton block size="lg" variant="text" onClick={onCancel}>Cancel link</KitButton>
      ) : null}
      {step === "missing" ? <KitButtonLink href="/" size="xl" block>Back to Blast</KitButtonLink> : null}
    </div>
  );
}

function OwnerRecovery({ step, account, busy, onRecover, recovery, offlineAuto }: TelegramPanelProps) {
  const [review, setReview] = useState(false);
  if (step !== "linked" && step !== "consent") {
    return null;
  }
  if (offlineAuto?.enabled) {
    return <p className={styles.help}>Turn off Auto before recovering your AI wallet.</p>;
  }
  if (!onRecover) {
    return account?.wallet ? <p className={styles.help}>Recovery unavailable. Keep your Privy sign-in method safe.</p> : null;
  }

  function openPrivy() {
    setReview(false);
    onRecover?.();
  }

  return (
    <section className={styles.recovery} aria-label="Owner recovery">
      {review ? (
        <>
          <strong>Recover your AI wallet</strong>
          <p>Privy can show your private key. Anyone with it can spend your funds.</p>
          <p>Use a private device. Never paste the key into Blast or Telegram.</p>
          <KitButton size="lg" disabled={busy} onClick={openPrivy}>Open Privy</KitButton>
          <KitButton size="lg" variant="text" disabled={busy} onClick={() => setReview(false)}>Cancel</KitButton>
        </>
      ) : (
        <>
          {recovery === "failed" ? (
            <p role="alert">Couldn’t open recovery. Sign in again with the Blast account that created the AI wallet.</p>
          ) : null}
          {recovery === "closed" ? <p role="status">Privy closed. Only you can check whether you saved the key.</p> : null}
          <KitButton
            size="lg" variant="text" disabled={busy} loading={recovery === "opening"} loadingLabel="Verifying ownership"
            onClick={() => setReview(true)}
          >Recover AI wallet</KitButton>
        </>
      )}
    </section>
  );
}

function ConnectionNote({ step, disconnected, account, signer, offlineAuto }: TelegramPanelProps) {
  if (step === "linked" && (offlineAuto?.enabled || signer === "pending" || signer === "uncertain")) {
    return <p className={styles.help}>Disconnect stops Telegram commands. Turn off Auto below to revoke wallet access.</p>;
  }
  if (disconnected) {
    return <p className={styles.help} role="status">Telegram disconnected. Your wallets stay in Blast.</p>;
  }
  if (step === "pending") {
    return <p className={styles.help}>Read-only wallet access and alerts. AI chat uses your Blast account credits. No trades or transfers.</p>;
  }
  if (step === "linked" && account?.wallet) {
    return <p className={styles.help}>Disconnecting keeps your AI wallet in Blast.</p>;
  }
  return null;
}

function MainWallet({ step, address, botUsername, telegramId }: Pick<TelegramPanelProps, "step" | "address" | "botUsername" | "telegramId">) {
  if (!address) {
    return null;
  }

  return (
    <div className={styles.wallet}>
      {step === "linked"
        ? <span>Main wallet · {shortCoinType(address)} · Read only</span>
        : <CopyAddress value={address} label="Sui" copyLabel="Copy wallet address" />}
      <span>@{botUsername}</span>
      {telegramId ? <span>Telegram ID {telegramId}</span> : null}
    </div>
  );
}

type WalletControls = Pick<TelegramPanelProps, "busy" | "walletAction" | "onWalletAction" | "showDeposit" | "ownerBuy" | "offlineAuto" | "signer">;

function walletLabel({ signer, offlineAuto, ownerBuy }: WalletControls) {
  if (signer === "uncertain" || signer === "pending") return "Check access";
  if (offlineAuto?.enabled) return "Wallet access granted";
  return ownerBuy ? "Owner approval" : "Trading off";
}

function AIWallet({ account, ...controls }: WalletControls & { account: LinkedAccount }) {
  return (
    <section className={"k-card " + styles.ai} aria-labelledby="ai-title">
      <div className={styles.row}>
        <h2 id="ai-title">AI wallet</h2>
        <span>{walletLabel(controls)}</span>
      </div>
      {account.wallet
        ? <WalletBalance wallet={account.wallet} {...controls} />
        : <CreateWallet {...controls} />}
      {controls.ownerBuy ? <OwnerBuy {...controls.ownerBuy} busy={controls.busy} /> : null}
    </section>
  );
}

const exampleSwapAmount = { n: 1n, scale: 2 };

function SwapTerms({ terms, coinType }: Pick<AutoControls, "terms" | "coinType">) {
  const symbol = coinType.split("::").at(-1);
  if (!terms) {
    return (
      <>
        <p>After setup, one new <strong>swap</strong> message buys {symbol} for <strong>0.001 SUI</strong> in your private chat. No website approval.</p>
        <div className={styles.row}><span>Slippage 0.5%</span><span>Gas up to 0.05 SUI</span></div>
      </>
    );
  }
  const cap = exactDecimal(terms.maxAmount);
  const example = cap && compareExact(cap, exampleSwapAmount) >= 0 ? "0.01" : terms.maxAmount;
  return (
    <>
      {terms.repeat ? (
        <>
          <div className={styles.row}><strong>Up to {terms.maxAmount} SUI per order</strong></div>
          <p>Each new swap command in your private chat buys {symbol} for the amount you type. No website approval. Total spend can exceed {terms.maxAmount} SUI.</p>
        </>
      ) : (
        <>
          <div className={styles.row}><strong>Up to {terms.maxAmount} SUI</strong><span>One {symbol} order</span></div>
          <p>Blast swaps exactly the amount you type in your private chat. No website approval.</p>
        </>
      )}
      <div className={styles.deposit}>Example command<code>swap {example} SUI to {symbol}</code></div>
      <div className={styles.row}><span>Fee included</span><strong>Up to {bpsPercent(terms.maxFeeBps)}</strong></div>
      <div className={styles.row}><span>Max slippage</span><strong>{bpsPercent(terms.slippageBps)}</strong></div>
      <div className={styles.row}><span>Gas extra</span><strong>Up to {atomsGrouped(terms.gasBudgetMist, 9)} SUI</strong></div>
    </>
  );
}

type SignerControls = AutoControls & Pick<TelegramPanelProps, "busy" | "signer">;

function SignerAction({ approval, terms, enabled, expiresAtMs, signer, busy, onChange, onRefresh, unavailable }:
  SignerControls & { unavailable: boolean }) {
  if (signer === "uncertain") {
    return <KitButton block size="lg" disabled={busy || !onRefresh} onClick={onRefresh}>Check wallet access</KitButton>;
  }
  const enableLabel = expiresAtMs === null ? "Enable Auto · full AI wallet access" : terms?.repeat
    ? "Enable repeat swaps · " + terms.maxAmount + " SUI max per order"
    : terms ? "Enable Auto · " + terms.maxAmount + " SUI max" : "Enable one swap";
  return (
    <KitButton
      block wrap size="xl" variant={enabled ? "default" : "primary"} loading={signer === "pending"}
      loadingLabel="Checking access" disabled={busy || !onChange || (!enabled && unavailable)}
      data-telegram-signer={enabled ? "remove" : "enable"} data-telegram-approval={approval}
      onClick={(event) => onChange?.(event.nativeEvent)}
    >{enabled ? "Turn off Auto" : enableLabel}</KitButton>
  );
}

function AutoSwap(props: SignerControls) {
  const { terms, coinType, address, expiresAtMs, revokeOnly } = props;
  const [expired, setExpired] = useState(() => expiresAtMs !== null && Date.now() >= expiresAtMs);
  useEffect(() => {
    if (expired || expiresAtMs === null) return;
    const deadline = expiresAtMs;
    function scheduleExpiry(): ReturnType<typeof setTimeout> {
      const remaining = deadline - Date.now();
      return setTimeout(() => {
        if (Date.now() >= deadline) setExpired(true);
        else timer = scheduleExpiry();
      }, Math.min(Math.max(0, remaining), 2_147_483_647));
    }
    let timer = scheduleExpiry();
    return () => clearTimeout(timer);
  }, [expired, expiresAtMs]);
  const expiry = expiresAtMs === null ? null : new Date(expiresAtMs).toISOString();
  const unavailable = expired || revokeOnly === true;
  return (
    <section className={styles.recovery} aria-label="Telegram Auto">
      <strong>{terms?.repeat ? "Repeat swaps" : "Telegram swap"} · Sui mainnet</strong>
      <div className={styles.deposit}>AI wallet<code>{address}</code></div>
      {unavailable ? <p>Swaps unavailable.</p> : (
        <>
          <SwapTerms terms={terms} coinType={coinType} />
          <details className={styles.deposit}><DisclosureSummary inline>Coin type</DisclosureSummary><code>{coinType}</code></details>
        </>
      )}
      {expiry === null ? (
        <p><strong>Full wallet access until you turn off Auto.</strong> Only Blast checks these trade limits. The bot can spend the entire AI wallet, even after disconnect. Your main wallet stays separate.</p>
      ) : (
        <>
          <p>{expired ? "Expired" : "Expires"} <time dateTime={expiry}>{expiry.slice(0, 19).replace("T", " ")} UTC</time></p>
          <p>Blast limits the trade. Privy restricts direct transfers and expiry. <strong>A compromised bot could spend the full AI wallet.</strong></p>
        </>
      )}
      <SignerAction {...props} unavailable={unavailable} />
    </section>
  );
}

const notice = {
  idle: "",
  loading: "",
  stale: "AI wallet not ready. Reload Blast before reviewing your buy.",
  unavailable: "No buy ready. Check the request and your AI wallet balance in Telegram.",
  expired: "Quote expired. Request a new buy in Telegram.",
  refused: "Nothing sent. Reload Blast to verify your wallet, then request a new buy in Telegram.",
};

function OwnerBuy({ view, busy, onOpen, onConfirm, onCheckReceipt, onDismiss }: OwnerBuyControls & { busy?: boolean }) {
  if ("quote" in view) {
    const { quote, address, expiresLabel } = view;
    const signing = view.phase === "signing";
    return (
      <div className={styles.deposit}>
        <strong>Live buy · Sui mainnet</strong>
        <div className={styles.row}><span>You spend</span><strong>{quote.amount} SUI</strong></div>
        <div className={styles.row}><span>Estimated</span><strong>{quote.output} {quote.symbol}</strong></div>
        <div className={styles.row}><span>Minimum</span><b>{quote.minimum} {quote.symbol}</b></div>
        <div className={styles.row}><span>Slippage</span><span>{bpsPercent(quote.slippageBps)}</span></div>
        <div className={styles.row}><span>Quoted fee</span><span>{quote.fee}</span></div>
        <div className={styles.row}><span>Gas cap</span><span>{atomsGrouped(quote.gasBudgetMist, 9)} SUI</span></div>
        <div>Coin type<br /><code>{quote.coinType}</code></div>
        <div>Signing AI wallet<br /><code>{address}</code></div>
        <p>Expires at {expiresLabel}. This purchase is final.</p>
        <KitButton
          block size="xl" variant="primary" loading={signing} loadingLabel="Signing buy"
          disabled={busy} onClick={(event) => onConfirm(event.nativeEvent)}
        >Sign &amp; buy for {quote.amount} SUI</KitButton>
        <KitButton size="lg" variant="text" disabled={busy} onClick={onDismiss}>Dismiss review</KitButton>
      </div>
    );
  }
  if ("digest" in view) return <BuyReceipt view={view} busy={busy} onCheckReceipt={onCheckReceipt} />;
  return (
    <>
      {notice[view.phase] ? <p role="alert">{notice[view.phase]}</p> : null}
      {view.phase === "stale" ? (
        <KitButton block size="lg" disabled={busy} onClick={() => window.location.reload()}>Reload Blast</KitButton>
      ) : (
        <KitButton
          block size="lg" disabled={busy} loading={view.phase === "loading"} loadingLabel="Checking pending buy"
          onClick={onOpen}
        >Review pending buy</KitButton>
      )}
    </>
  );
}

const receipt = {
  submitting: "Submitting buy. Keep this page open.",
  checking: "Checking the original transaction.",
  confirmed: "Buy confirmed. Refresh your balance.",
  submitted: "Buy submitted. Check the receipt for confirmation.",
  failed: "Buy failed. Check the transaction for gas charges.",
  unknown: "Submission unconfirmed. Don’t send another buy.",
};

function BuyReceipt({ view, busy, onCheckReceipt }: Readonly<{
  view: Extract<BuyView, { digest: string }>;
  busy?: boolean;
  onCheckReceipt(): void;
}>) {
  const { explorer } = useDevicePrefs();
  const href = explorerTransactionUrl(explorer, view.digest);
  return (
    <div className={styles.deposit} role="status">
      <strong>{receipt[view.phase]}</strong>
      <code>{view.digest}</code>
      {view.checkFailed ? <p>Receipt unavailable. Check again later or view the transaction.</p> : null}
      {view.phase === "unknown" || view.phase === "submitted" || view.phase === "checking" ? (
        <KitButton
          block size="lg" variant="primary" disabled={busy} loading={view.phase === "checking"}
          loadingLabel="Checking receipt" onClick={onCheckReceipt}
        >Check receipt</KitButton>
      ) : null}
      {href ? (
        <KitButtonLink href={href} prefetch={false} target="_blank" rel="noopener noreferrer" size="lg" block>
          View transaction
        </KitButtonLink>
      ) : null}
    </div>
  );
}

function CreateWallet({ busy, walletAction, onWalletAction }: WalletControls) {
  const [confirming, setConfirming] = useState(false);
  function create() {
    setConfirming(false);
    onWalletAction?.("create");
  }

  return (
    <>
      <p>Create a separate Sui wallet. Auto trading and withdrawals are off.</p>
      {confirming ? <p>Privy will create this wallet for you. This gives Telegram no signing permission.</p> : null}
      <div className={styles.row}>
        <KitButton size="lg" disabled={busy} loading={walletAction === "create"} loadingLabel="Creating wallet" onClick={confirming ? create : () => setConfirming(true)}>
          {confirming ? "Confirm creation" : "Create AI wallet"}
        </KitButton>
        {confirming ? (
          <KitButton variant="text" size="lg" onClick={() => setConfirming(false)}>Cancel</KitButton>
        ) : (
          <KitButton variant="text" size="lg" disabled={busy} loading={walletAction === "refresh"} loadingLabel="Refreshing wallet" onClick={() => onWalletAction?.("refresh")}>
            Refresh
          </KitButton>
        )}
      </div>
    </>
  );
}

type BalanceProps = WalletControls & { wallet: NonNullable<LinkedAccount["wallet"]> };

function WalletBalance({ wallet, busy, showDeposit, walletAction, onWalletAction }: BalanceProps) {
  const depositing = showDeposit && wallet.depositEnabled && !busy;
  return (
    <>
      <div className={styles.row} aria-live="polite">
        <strong>{wallet.balanceMist === null ? "Balance unavailable" : <><OwnAmount text={atomsGrouped(wallet.balanceMist, 9)} /> SUI</>}</strong>
        <span>{shortCoinType(wallet.address)}</span>
      </div>
      <p>Withdrawals are off here.</p>
      {!wallet.depositEnabled ? <p>Deposits are off. Don’t send funds.</p> : null}
      {depositing ? <DepositAddress address={wallet.address} /> : null}
      <div className={styles.row}>
        {wallet.depositEnabled && !depositing ? (
          <KitButton size="lg" disabled={busy} loading={walletAction === "deposit"} loadingLabel="Checking wallet" onClick={() => onWalletAction?.("deposit")}>
            Deposit SUI
          </KitButton>
        ) : null}
        <KitButton variant="text" size="lg" disabled={busy} loading={walletAction === "refresh"} loadingLabel="Refreshing wallet" onClick={() => onWalletAction?.("refresh")}>
          Refresh balance
        </KitButton>
      </div>
    </>
  );
}

function DepositAddress({ address }: Readonly<{ address: string }>) {
  async function copyDeposit() {
    await navigator.clipboard.writeText(address);
    return true;
  }

  return (
    <div className={styles.deposit} aria-live="polite">
      <strong>Send SUI on Sui mainnet only</strong>
      <code>{address}</code>
      <CopyButton size="md" variant="default" label="Copy AI wallet address" onCopy={copyDeposit}>
        Copy AI wallet address
      </CopyButton>
    </div>
  );
}

/** What the code still needs, in the button's words; null once it can be sent. */
const CODE_BLOCKS = {
  empty: { reason: "Paste your Blast code" },
  wrong: { reason: "Check the code", tone: "wrong" },
  ready: null,
} as const;

function codeState(text: string): keyof typeof CODE_BLOCKS {
  if (!text) return "empty";
  return /^[0-9a-f]{16}$/.test(text) ? "ready" : "wrong";
}

function CodeEntry({ busy, onAction }: Pick<TelegramPanelProps, "busy" | "onAction">) {
  const input = useRef<HTMLInputElement>(null);
  const [entry, setEntry] = useState<keyof typeof CODE_BLOCKS>("empty");
  const block = CODE_BLOCKS[entry];
  function confirm() {
    const field = input.current;
    if (!field || entry !== "ready") return;
    const code = field.value.trim();
    field.value = "";
    setEntry("empty");
    onAction?.(code);
  }
  return (
    <>
      <FieldGroup label="Blast code" htmlFor="telegram-code">
        <FieldInput
          id="telegram-code" ref={input} mono disabled={busy} placeholder="Paste 16 characters"
          autoComplete="off" autoCapitalize="none" spellCheck={false}
          onChange={(event) => setEntry(codeState(event.currentTarget.value.trim()))}
        />
      </FieldGroup>
      <MainAction verb="Connect Telegram" block={block && { ...block, goTo: () => input.current?.focus() }} working={busy ? "Connecting…" : null} onPress={confirm} />
    </>
  );
}
