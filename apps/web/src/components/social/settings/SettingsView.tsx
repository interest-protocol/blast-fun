"use client";

import { transactionDelayEnabled } from "#web/components/social/transaction-delay.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { AudioMenu } from "#web/components/blast-ui/AudioMenu.tsx";
import { useTouchAudioDevice } from "#web/components/blast-feel/feel-sound-pref.ts";
import { Switch } from "./SettingsSwitch";

import { diagnosticMessage } from "#web/lib/errors.ts";

import clsx from "clsx";
import { useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";

import { EXPLORER_NAMES } from "@blast/core/lib/explorer.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { HomeAppearanceMenu, PaletteName } from "#web/components/blast-ui/controls.ts";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { AnimationControl, ThemeControl } from "#web/components/blast-ui/ThemeControl.tsx";
import type { SocialAccountWallet } from "@blast/core/web/contracts/me.ts";
import { SOCIAL_EXPLORERS, type NotificationPreferenceKey, type SocialExplorer, type SocialSettingsResponse } from "@blast/core/web/contracts/settings.ts";

import styles from "./SettingsView.module.css";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { SkeletonBox, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { NextIcon, PlusIcon, WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { useExternalWalletApp } from "../use-external-wallet-app";
import { recordedWalletApp, walletApp } from "./wallet-app";
import { COPY, LINK_WALLET_BUTTON_ID, NOTIFICATION_ROWS, shortWallet, walletName, walletNoun, walletRows, walletSince } from "./settings-model";

/**
 * Settings (FEATURE-MAP §7) as the Settings board draws it: Wallets, Appearance (theme, naming people on the tape), Notifications, Transactions
 * and Account. Presentational:
 * the screen (`SettingsScreen`) owns the data and the saves, and the
 * development fixture renders the same view with the design's sample account.
 *
 * - `account`: a signed-in account with its stored settings; every group.
 * - `loading`: the account or its settings are being read; the groups keep
 *   their shape and the controls wait (`aria-busy`).
 * - `error`: they could not be read; device settings stay usable and a retry
 *   is offered.
 * - `visitor` (signed out) and `no-account` (signed in, no Blast Account):
 *   all groups stay visible; account actions ask the visitor to sign in.
 */
export type SettingsMode = "account" | "loading" | "error" | "visitor" | "no-account";

export type SettingsViewProps = Readonly<{
  mode: SettingsMode;
  errorMessage?: string;
  /** The stored settings as shown (with any change not yet confirmed). Required in `account` mode. */
  settings: SocialSettingsResponse | null;
  /** The account's wallets (`me.wallets`). */
  wallets: readonly SocialAccountWallet[];
  /** How many wallets to hold room for while they load. */
  walletCount?: number;
  /** The current account and its wallets are available independently of Settings. */
  accountReady?: boolean;
  callsign: string | null;
  celebrate: boolean;
  /** Whether this device names people the viewer follows on the live tape (`buyAlerts`). */
  buyAlerts: boolean;
  /** Whether a light trails the mouse on this device. */
  cursorGlow: boolean;
  /** Whether a coin in Blast mode takes no second buy on this device while one is on its way. */
  oneBuy: boolean;
  /** The explorer shown: the account's in `account` mode, else this device's. */
  explorer: SocialExplorer;
  onNotification(key: NotificationPreferenceKey, on: boolean): void;
  onCelebrate(on: boolean): void;
  onBuyAlerts(on: boolean): void;
  onCursorGlow(on: boolean): void;
  onOneBuy(on: boolean): void;
  onTransactionDelay(on: boolean): void;
  onExplorer(explorer: SocialExplorer): void;
  onLinkWallet(): void;
  onUnlinkWallet?(wallet: SocialAccountWallet): void;
  onLogOut(): void;
  onSignIn(): void;
  onRetry(): void;
  /** Whether a log-out is running (its row waits). */
  loggingOut?: boolean;
}>;

function Group({ id, title, children, busy, className }: Readonly<{ id: string; title: string; children: ReactNode; busy?: boolean; className?: string }>) {
  const phone = usePhoneLayout();
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!phone) return;
    function openLinkedGroup() {
      if (!disclosure.current || window.location.hash !== `#${id}`) return;
      disclosure.current.open = true;
    }
    openLinkedGroup();
    window.addEventListener("hashchange", openLinkedGroup);
    return () => window.removeEventListener("hashchange", openLinkedGroup);
  }, [id, phone]);

  const content = (
    <>
      <div className={clsx("card", styles.box)} data-surface="">
        {children}
      </div>
    </>
  );
  return (
    <section aria-busy={busy || undefined} aria-labelledby={phone ? undefined : id} className={clsx(styles.group, className)}>
      {phone ? (
        <details
          className={styles.disclosure}
          id={id}
          ref={disclosure}
          onToggle={({ currentTarget }) => {
            if (!currentTarget.open) return;
            const { bottom, height } = currentTarget.getBoundingClientRect();
            const style = getComputedStyle(currentTarget);
            const limit = window.innerHeight - parseFloat(style.scrollMarginBlockEnd);
            if (bottom > limit) {
              const fits = height + parseFloat(style.scrollMarginBlockStart) <= limit;
              currentTarget.scrollIntoView({ block: fits ? "end" : "start" });
            }
          }}
        >
          <DisclosureSummary>{title}</DisclosureSummary>
          {content}
        </details>
      ) : (
        <>
          <h2 className={styles.label} id={id}>{title}</h2>
          {content}
        </>
      )}
    </section>
  );
}

function Text({ title, sub, danger = false }: Readonly<{ title: string; sub?: ReactNode; danger?: boolean }>) {
  return (
    <span className={styles.text}>
      <b className={danger ? styles.danger : undefined}>{title}</b>
      {sub === undefined ? null : <span>{sub}</span>}
    </span>
  );
}

function ThemePicker() {
  const open = useContext(HomeAppearanceMenu);
  const name = useContext(PaletteName);
  if (!open) return <ThemeControl />;
  return (
    <KitButton
      aria-haspopup="dialog"
      aria-label={name ? `Theme, ${name}` : "Theme"}
      className={toolbar.action}
      onClick={() => open("theme")}
    >
      {name ?? <SkeletonText>Blast Original</SkeletonText>}
    </KitButton>
  );
}

function SwitchRow(props: Readonly<{ title: string; on: boolean | null; onChange(on: boolean): void; busy: boolean }>) {
  return (
    <div aria-busy={props.busy || undefined} className={styles.row}>
      <Text title={props.title} />
      {props.on === null ? (
        <span className={styles.unavailable}>Unavailable</span>
      ) : (
        <Switch busy={props.busy} label={props.title} on={props.on} onChange={props.onChange} />
      )}
    </div>
  );
}

/** Explorer: the shared select of the supported explorers. */
function ExplorerControl({ value, onChange }: Readonly<{ value: SocialExplorer; onChange(explorer: SocialExplorer): void }>) {
  return (
    <SelectField
      aria-label="Explorer"
      variant="toolbar"
      className={styles.explorer}
      onChange={(event) => {
        const next = SOCIAL_EXPLORERS.find((explorer) => explorer === event.currentTarget.value);
        if (next && next !== value) onChange(next);
      }}
      value={value}
    >
      {SOCIAL_EXPLORERS.map((explorer) => <option key={explorer} value={explorer}>{EXPLORER_NAMES[explorer]}</option>)}
    </SelectField>
  );
}

/** The remembered app name lives in localStorage, which only the browser has and nothing announces changes to. */
function noopSubscribe(): () => void {
  return () => {};
}

function WalletRow({ wallet, onUnlink, unavailable }: Readonly<{
  unavailable: boolean;
  wallet: SocialAccountWallet;
  onUnlink?: SettingsViewProps["onUnlinkWallet"];
}>) {
  const app = useSyncExternalStore(noopSubscribe, () => walletApp(wallet), () => recordedWalletApp(wallet));
  const name = walletName({ kind: wallet.kind, app: app ?? undefined });
  return (
    <div className={clsx(styles.row, styles.tall, styles.wallet)}>
      <span aria-hidden="true" className={styles.walletIcon}>
        <WalletIcon />
      </span>
      <span className={styles.text}>
        <span className={styles.walletName}><b>{name}</b>{unavailable && onUnlink ? <span>Can’t open here</span> : null}</span>
        <CopyValue label={`${name} address`} description={walletSince(wallet)} value={wallet.address}>{shortWallet(wallet.address)}</CopyValue>
      </span>
      <div className={styles.walletActions}>
        {wallet.kind !== "embedded" && onUnlink ? (
          <KitButton aria-label={`Unlink ${walletNoun(name)} ${shortWallet(wallet.address)}`} variant="text" onClick={() => onUnlink(wallet)}>
            Unlink
          </KitButton>
        ) : null}
      </div>
    </div>
  );
}

/** Touch devices only. The style sheet hides it elsewhere, so the server's first frame has its place on a phone. */
function PhoneSoundSettings() {
  const touch = useTouchAudioDevice();
  return <Group className={styles.touch} id="settings-feel" title="Feel">
    <div className={styles.row}>
      <Text title="Sound" sub="Music, trades and alerts" />
      {touch ? <AudioMenu /> : null}
    </div>
  </Group>;
}

export function SettingsView(input: SettingsViewProps) {
  let props = input;
  const { mode } = props;
  const unavailable = mode === "visitor" || mode === "no-account";
  const settings = unavailable ? null : props.settings;
  const busy = mode === "loading";
  const accountBusy = busy && !props.accountReady;
  const visitor = mode === "visitor";
  if (unavailable) props = { ...props, settings: null, wallets: [], callsign: null };
  if (visitor) props = {
    ...props,
    onNotification: props.onSignIn,
    onLinkWallet: props.onSignIn,
  };

  return (
    // Wallets first (connect and disconnect), then how Blast looks and talks, then log out last (Jose, 2026-12-18).
    <div className={styles.set} data-surface="">
      <WalletSettings props={props} busy={accountBusy} />

      <Group id="settings-appearance" title="Appearance">
        <div className={styles.row}>
          <Text title={COPY.theme.title} />
          <ThemePicker />
        </div>
        <div className={styles.row}>
          <Text title="Animations" />
          <AnimationControl />
        </div>
        {/* What the live tape shows, not something the viewer is told about: it belongs here, not under Notifications. */}
        <SwitchRow
          busy={false}
          on={props.buyAlerts}
          onChange={props.onBuyAlerts}
          title={COPY.buyAlerts.title}
        />
        {/* Only a mouse has a light. The style sheet hides the row on a touch screen, so the server's first frame is right there too. */}
        <div className={styles.mouse}>
          <SwitchRow
            busy={false}
            on={props.cursorGlow}
            onChange={props.onCursorGlow}
            title={COPY.cursorGlow.title}
          />
        </div>
      </Group>

      <PhoneSoundSettings />

      <Group id="settings-notifications" title="Notifications">
        {NOTIFICATION_ROWS.map((row) => (
          <SwitchRow
            busy={busy}
            key={row.key}
            on={mode === "error" ? null : settings?.notifications[row.key] ?? true}
            onChange={(on) => props.onNotification(row.key, on)}
            title={row.title}
          />
        ))}
        <SwitchRow
          busy={false}
          on={props.celebrate}
          onChange={props.onCelebrate}
          title={COPY.celebrations.title}
        />
      </Group>

      <TransactionSettings props={props} busy={busy} />

      {mode === "error" ? (
        <EmptyState action={<KitButton size="sm" onClick={props.onRetry}>Try again</KitButton>} framed role="alert" title={<>Your settings couldn&rsquo;t load</>}>
          {props.errorMessage ?? diagnosticMessage("Nothing was changed. Check your connection, then try again.")}
        </EmptyState>
      ) : null}

      <Group id="settings-account" title="Account">
        {mode === "visitor" ? (
          <BoardAction surface="plain" className={clsx(styles.row, styles.action)} onClick={props.onSignIn}>
            <Text title={COPY.signIn.title} />
            <NextIcon className={styles.chev} />
          </BoardAction>
        ) : (
          <BoardAction surface="plain"
            aria-busy={props.loggingOut || undefined}
            aria-label={props.callsign ? `Log out @${props.callsign}` : undefined}
            className={clsx(styles.row, styles.action, styles.dangerRow)}
            disabled={accountBusy || props.loggingOut}
            onClick={props.onLogOut}
          >
            <Text danger title={COPY.logOut.title} />
          </BoardAction>
        )}
      </Group>
    </div>
  );
}

function TransactionSettings({ props, busy }: Readonly<{ props: SettingsViewProps; busy: boolean }>) {
  return (
    <Group busy={busy} id="settings-transactions" title="Transactions">
      <div className={clsx(styles.row, styles.tall)}>
        <Text sub={COPY.explorer.sub} title={COPY.explorer.title} />
        {busy ? (
          <SkeletonBox className={styles.fieldSize} />
        ) : (
          <ExplorerControl onChange={props.onExplorer} value={props.explorer} />
        )}
      </div>
      <div className={clsx(styles.row, styles.tall)}>
        <Text sub={COPY.transactionDelay.sub} title={COPY.transactionDelay.title} />
        {busy ? <SkeletonBox className={styles.switchSize} /> : (
          <AccountOnly props={props}>
            {(settings) => <Switch label={COPY.transactionDelay.title} on={transactionDelayEnabled(settings)} onChange={props.onTransactionDelay} busy={false} />}
          </AccountOnly>
        )}
      </div>
      {/* Blast mode needs a mouse. */}
      <div className={styles.mouse}>
        <div className={clsx(styles.row, styles.tall)}>
          <Text sub={COPY.oneBuy.sub} title={COPY.oneBuy.title} />
          <Switch busy={false} label={COPY.oneBuy.title} on={props.oneBuy} onChange={props.onOneBuy} />
        </div>
      </div>
    </Group>
  );
}

/** An account-stored setting: its control once read, sign-in for a visitor, else unavailable. */
function AccountOnly({ props, children }: Readonly<{ props: SettingsViewProps; children: (settings: SocialSettingsResponse) => ReactNode }>) {
  if (props.mode === "account" && props.settings) return children(props.settings);
  if (props.mode === "visitor" || props.mode === "no-account") return <KitButton onClick={props.onSignIn} size="xs" variant="text">Sign in</KitButton>;
  return <span className={styles.unavailable}>Unavailable</span>;
}

/** One place per wallet on its way, the Blast wallet's first; none for a visitor. */
function waitingWallets(count = 1): number[] {
  return Array.from({ length: count }, (_, index) => index + 1);
}

function WalletSettings({ props, busy }: Readonly<{ props: SettingsViewProps; busy: boolean }>) {
  const resolveExternal = useExternalWalletApp(props.mode === "account" && props.wallets.some(({ kind }) => kind === "external"));
  return (
    <Group busy={busy} id="settings-wallets" title="Wallets">
      {busy ? (
        waitingWallets(props.walletCount).map((place) => (
          <div className={clsx(styles.row, styles.tall, styles.wallet)} key={place}>
            <span aria-hidden="true" className={styles.walletIcon}>
              <WalletIcon />
            </span>
            <span className={styles.text}>
              <b>{place === 1 ? walletName({ kind: "embedded" }) : <SkeletonText>Linked wallet</SkeletonText>}</b>
              <SkeletonBox className={styles.line} />
            </span>
          </div>
        ))
      ) : (
        walletRows(props.wallets).map((wallet) => (
          <WalletRow
            key={wallet.address}
            onUnlink={props.mode === "account" ? props.onUnlinkWallet : undefined}
            unavailable={wallet.kind === "external" && resolveExternal?.(wallet.address) === null}
            wallet={wallet}
          />
        ))
      )}
      <BoardAction surface="plain" className={clsx(styles.row, styles.tall, styles.wallet, styles.action)} disabled={busy} id={LINK_WALLET_BUTTON_ID} onClick={props.onLinkWallet}>
        <span aria-hidden="true" className={styles.walletIcon}>
          <PlusIcon />
        </span>
        <Text title={COPY.link.title} />
      </BoardAction>
    </Group>
  );
}
