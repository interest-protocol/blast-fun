"use client";

import { bpsPercent } from "@blast/core/lib/bps.ts";
import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { atomsGrouped, shortCoinType } from "@blast/core/web/format.ts";
import { useRef, useState } from "react";
import { useDevicePrefs } from "./device-prefs.ts";
import { FieldGroup, FieldInput } from "./kit/Field.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { CopyAddress } from "./CopyAddress.tsx";
import { DiagnosticText } from "./DiagnosticText.tsx";
import { HelmetMark, TelegramIcon } from "./Icons.tsx";
import { PageHeader } from "./PageHeader.tsx";
import { PendingPanel } from "./PendingPanel.tsx";
import { KitButton, KitButtonLink } from "./kit/KitButton.tsx";
import styles from "./TelegramPanel.module.css";

export type TelegramStep = "loading" | "signin" | "consent" | "pending" | "unconfirmed" | "cancel" | "linked" | "retry" | "missing";

const copy = {
  loading: ["Checking connection", "", ""],
  signin: ["Blast on Telegram", "Get alerts, check your SUI balance and chat with AI. Sign in with your existing Blast account.", "Sign in to Blast"],
  consent: ["Connect your private chat?", "Allow wallet balance checks and alerts. AI chat uses your Blast account credits. Telegram can’t trade or transfer funds.", "Continue to Telegram"],
  pending: ["Connect Telegram", "Check the bot name and tap Start. Enter the code from your own private chat within five minutes.", ""],
  unconfirmed: ["Connection unconfirmed", "Telegram may already be connected. Check the status before trying again.", "Check status"],
  cancel: ["Cancel Telegram link", "Checking whether this wallet is still connected.", "Retry cancellation"],
  linked: ["Telegram connected", "Send /balance in your private chat. Disconnect to stop alerts, wallet access and AI chat.", "Disconnect"],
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
  | { phase: "review" | "signing"; quote: Quote; address: string; expiresAtMs: number }
  | { phase: "submitting" | "checking" | "confirmed" | "submitted" | "failed" | "unknown"; digest: string; checkFailed?: boolean };

type OwnerBuyControls = Readonly<{
  view: BuyView;
  onOpen(): void;
  onConfirm(click: MouseEvent): void;
  onCheckReceipt(): void;
  onDismiss(): void;
}>;

export type TelegramPanelProps = Readonly<{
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

/** Private Telegram pairing, with optional read-only access to a separate AI wallet. */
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
          {step === "loading" ? <PendingPanel label="Checking your account" /> : null}
          {description ? <p>{description}</p> : null}
          <MainWallet step={step} address={address} botUsername={botUsername} telegramId={props.telegramId} />
          <ConnectionNote {...props} />
        </div>
        {error ? <div role="alert" className={styles.error}><DiagnosticText message={error} /></div> : null}
        <ConnectionActions {...props} />
        {step === "linked" && account ? (
          <AIWallet key={account.telegramId} {...props} account={account} />
        ) : null}
        <OwnerRecovery {...props} />
      </section>
    </main>
  );
}

function ConnectionActions({ step, chatHref, busy, onAction, onCancel, walletAction, recovery, ownerBuy }: TelegramPanelProps) {
  const action = copy[step][2];
  const phase = ownerBuy?.view.phase;
  const secondaryBusy = !!walletAction || recovery === "opening" ||
    phase === "loading" || phase === "signing" || phase === "submitting" || phase === "checking";
  return (
    <div className={styles.actions}>
      {chatHref ? (
        <KitButtonLink href={chatHref} prefetch={false} target="_blank" rel="noopener noreferrer" size="xl" variant={step === "pending" ? "default" : "primary"} block>
          Open Telegram
        </KitButtonLink>
      ) : null}
      {action ? (
        <KitButton
          variant={chatHref ? "default" : "primary"} block size="xl"
          disabled={secondaryBusy} loading={!!busy && !secondaryBusy} loadingLabel="Please wait" onClick={() => onAction?.()}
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

function OwnerRecovery({ step, account, busy, onRecover, recovery }: TelegramPanelProps) {
  const [review, setReview] = useState(false);
  if (step !== "linked" && step !== "consent") {
    return null;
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

function ConnectionNote({ step, disconnected, account }: TelegramPanelProps) {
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

type WalletControls = Pick<TelegramPanelProps, "busy" | "walletAction" | "onWalletAction" | "showDeposit" | "ownerBuy">;

function AIWallet({ account, ...controls }: WalletControls & { account: LinkedAccount }) {
  return (
    <section className={"k-card " + styles.ai} aria-labelledby="ai-title">
      <div className={styles.row}>
        <h2 id="ai-title">AI wallet</h2>
        <span>{controls.ownerBuy ? "Owner approval" : "Trading off"}</span>
      </div>
      {account.wallet
        ? <WalletBalance wallet={account.wallet} {...controls} />
        : <CreateWallet {...controls} />}
      {controls.ownerBuy ? <OwnerBuy {...controls.ownerBuy} busy={controls.busy} /> : null}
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
    const { quote, address, expiresAtMs } = view;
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
        <p>Expires at {new Date(expiresAtMs).toLocaleTimeString()}. This purchase is final.</p>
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
        <strong>{wallet.balanceMist === null ? "Balance unavailable" : atomsGrouped(wallet.balanceMist, 9) + " SUI"}</strong>
        <span>{shortCoinType(wallet.address)}</span>
      </div>
      <p>Withdrawals are off here. Telegram can’t move funds.</p>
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
      <CopyButton size="md" variant="secondary" label="Copy AI wallet address" onCopy={copyDeposit}>
        Copy AI wallet address
      </CopyButton>
    </div>
  );
}

function CodeEntry({ busy, onAction }: Pick<TelegramPanelProps, "busy" | "onAction">) {
  const input = useRef<HTMLInputElement>(null);
  const [valid, setValid] = useState(false);
  function confirm() {
    const field = input.current;
    if (!field || !valid) return;
    const code = field.value.trim();
    field.value = "";
    setValid(false);
    onAction?.(code);
  }
  return (
    <>
      <FieldGroup label="Blast code" htmlFor="telegram-code">
        <FieldInput
          id="telegram-code" ref={input} mono disabled={busy} placeholder="Paste 16 characters"
          autoComplete="off" autoCapitalize="none" spellCheck={false}
          onChange={(event) => setValid(/^[0-9a-f]{16}$/.test(event.currentTarget.value.trim()))}
        />
      </FieldGroup>
      <KitButton variant="primary" size="xl" block disabled={!valid} loading={!!busy} loadingLabel="Connecting" onClick={confirm}>
        Connect Telegram
      </KitButton>
    </>
  );
}
