"use client";

import { useRef, useState } from "react";
import { FieldGroup, FieldInput } from "./kit/Field.tsx";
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
  signin: ["Blast on Telegram", "Check your SUI balance in a private chat. Sign in with your existing Blast account.", "Sign in to Blast"],
  consent: ["Share your balance?", "Allow the bot to show this wallet’s SUI balance in your private chat. It can’t trade or transfer funds.", "Allow balance access"],
  pending: ["Connect Telegram", "Tap Start in Telegram. Only enter the code from your own private chat with this bot. It expires in five minutes.", ""],
  unconfirmed: ["Connection unconfirmed", "Telegram may already be connected. Check the status before trying again.", "Check status"],
  cancel: ["Cancel Telegram link", "Checking whether this wallet is still connected.", "Retry cancellation"],
  linked: ["Telegram connected", "Send /balance in your private chat. Disconnect to stop future balance checks.", "Disconnect"],
  retry: ["Connection unavailable", "", "Check connection"],
  missing: ["Blast wallet required", "Sign in to Blast with an account that already has a Sui wallet.", ""],
} as const;

export type TelegramPanelProps = Readonly<{
  step: TelegramStep;
  address?: string;
  botUsername?: string;
  chatHref?: string;
  busy?: boolean;
  error?: string;
  onAction?: (code?: string) => void;
  onCancel?: () => void;
}>;

/** Private Telegram pairing, restricted to balance reads. */
export function TelegramPanel({ step, address, botUsername, chatHref, busy, error, onAction, onCancel }: TelegramPanelProps) {
  const [title, description, action] = copy[step];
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
          {address ? (
            <div className={styles.wallet}>
              <CopyAddress value={address} label="Sui" copyLabel="Copy wallet address" />
              <span>@{botUsername}</span>
            </div>
          ) : null}
        </div>
        {error ? <div role="alert" className={styles.error}><DiagnosticText message={error} /></div> : null}
        <div className={styles.actions}>
          {chatHref ? (
            <KitButtonLink href={chatHref} prefetch={false} target="_blank" rel="noopener noreferrer" size="xl" variant={step === "pending" ? "default" : "primary"} block>
              Open Telegram
            </KitButtonLink>
          ) : null}
          {action ? (
            <KitButton
              variant={chatHref ? "default" : "primary"} block size="xl"
              loading={!!busy} loadingLabel="Please wait" onClick={() => onAction?.()}
            >{action}</KitButton>
          ) : null}
          {step === "pending" ? <CodeEntry busy={busy} onAction={onAction} /> : null}
          {step === "pending" || step === "unconfirmed" ? (
            <KitButton block size="lg" variant="text" onClick={onCancel}>Cancel link</KitButton>
          ) : null}
          {step === "missing" ? <KitButtonLink href="/" size="xl" block>Back to Blast</KitButtonLink> : null}
        </div>
      </section>
    </main>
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
