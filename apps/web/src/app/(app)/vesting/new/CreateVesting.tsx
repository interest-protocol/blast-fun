"use client";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";

import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { FieldGroup, SelectField, TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { AnimatePresence, domAnimation, LazyMotion, m, useIsPresent } from "motion/react";
import { Collapse } from "#web/components/blast-ui/Collapse.tsx";
import { T1 } from "#web/components/blast-ui/motion-tokens.ts";
import { instantFeedback, useFeedbackReveal } from "#web/components/blast-ui/feedback-motion.ts";
import { useRouter } from "next/navigation";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { SkeletonLine, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { CoinRowsLoading } from "#web/components/social/coins/CoinRowsLoading.tsx";
import clsx from "clsx";
import { useEffectEvent, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { SignInLink } from "#web/components/social/SignInGate.tsx";
import { KitDialog, KitDialogHeader, KitDialogPopup } from "#web/components/blast-ui/kit/KitDialog.tsx";
import {
  CloseIcon,
  WalletIcon,
} from "#web/components/blast-ui/Icons.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import { ECOSYSTEM_COIN_VIEWS } from "#web/components/social/coins/swap-model.ts";
import { TokenPicker } from "#web/components/social/coins/TokenPicker.tsx";
import { CoinIdentity } from "#web/components/social/coins/CoinIdentity.tsx";
import {
  PUBLIC_PREFERRED_COINS,
  type WalletCoinView,
} from "#web/components/social/coins/coin-model.ts";
import {
  formatVestingAmount,
  vestingPath,
} from "@blast/core/modules/vesting/model.ts";
import {
  amountAtoms,
  createIntent,
  CreationFieldError,
  maxVestingAtoms,
  vestingPortionAtoms,
  regularCheckpointReleases,
  splitReleaseAtoms,
  type CreationInput,
} from "#web/components/vesting/creation-model.ts";
import {
  listVestingCoins,
  resolveVestingCoin,
  vestingWalletCoins,
} from "#web/components/vesting/creation-coins.ts";
import { pendingCreation, recordCreation, forgetCreation, type CreationReceipt } from "#web/components/vesting/creation-recovery.ts";
import { useVestingWallet } from "#web/components/vesting/use-vesting-wallet.tsx";
import { useVestingAccountState, vestingAccountKey } from "#web/components/vesting/use-account-state.ts";
import { VestingReviewRequiredError, VestingSubmissionPendingError } from "#web/components/vesting/vesting-errors.ts";
import { Address } from "#web/components/vesting/parts.tsx";
import { ScheduleField } from "#web/components/blast-ui/blocks/vesting/ScheduleField.tsx";
import { WalletAddressField } from "#web/components/blast-ui/blocks/vesting/WalletAddressField.tsx";
import { LiveSummary } from "#web/components/blast-ui/blocks/vesting/CreationSummary.tsx";
import { CreationReview, type CreationReviewState } from "#web/components/blast-ui/blocks/vesting/CreationReview.tsx";
import { reportVestingAction } from "#web/components/vesting/feedback.ts";
import styles from "#web/components/blast-ui/blocks/vesting/Vesting.module.css";
import createStyles from "#web/components/blast-ui/blocks/vesting/Creation.module.css";
import { atomsValue } from "@blast/core/web/format.ts";
import { useWalletCoinBalance } from "#web/components/social/coins/use-wallet-coin-balance.ts";

const ZERO_ATOMS = 0n;
const compactAmount = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 4,
});

const INITIAL: CreationInput = {
  coinType: "",
  decimals: 0,
  total: "",
  beneficiary: "",
  kind: "linear",
  start: "",
  end: "",
  periodDays: "30",
  periods: "12",
  cliffDays: "",
  releases: [{ key: "first", date: "", amount: "" }],
  cancelable: false,
  refund: "",
  capRecipient: "",
};

function creationIssue(
  draft: CreationInput,
  coin: WalletCoinView | null,
  available: bigint | null,
  sponsored = false,
): CreationFieldError | null {
  if (!coin)
    return new CreationFieldError("coin", "Select a coin to continue.");
  try {
    if (
      available !== null &&
      amountAtoms(draft.total, coin.decimals) >
        maxVestingAtoms(coin.coinType, available, sponsored)
    ) {
      return new CreationFieldError(
        "total",
        sponsored
          ? "This exceeds your available balance."
          : "This exceeds your available balance. Use Max to keep SUI for gas.",
      );
    }
    createIntent(draft);
    return null;
  } catch (caught) {
    return caught instanceof CreationFieldError
      ? caught
      : new CreationFieldError("releases", "Check the schedule values.");
  }
}

/** A linked coin outside the catalog takes precision and metadata from the chain, through the
 * same resolver the picker uses. The URL only names the type. */
function useLinkedCoin(initialCoin?: string) {
  const catalog = ECOSYSTEM_COIN_VIEWS.find(item => item.coinType === initialCoin) ?? null;
  const linked = useQuery({
    queryKey: ["blast", "vesting-coin", initialCoin],
    enabled: !catalog && !!initialCoin?.includes("::"),
    queryFn: ({ signal }) => resolveVestingCoin(initialCoin!, signal),
    staleTime: Infinity,
    retry: 1,
  });
  return {
    coin: catalog ?? linked.data ?? null,
    linking: linked.isPending && linked.fetchStatus !== "idle",
    failed: linked.isError,
  };
}

/** The shown coin owns precision, even when a linked coin resolves after other fields were typed. */
function withCoinPrecision(draft: CreationInput, coin: WalletCoinView | null): CreationInput {
  return coin ? { ...draft, coinType: coin.coinType, decimals: coin.decimals } : draft;
}

function useCreationForm(initialCoin?: string) {
  const wallet = useVestingWallet();
  const hidden = useShellPrefs().amountsHidden;
  const owner = vestingAccountKey(wallet.viewer, wallet.wallet);
  const currentOwner = useRef(owner);
  useLayoutEffect(() => { currentOwner.current = owner; }, [owner]);
  const toast = useToast();
  const router = useRouter();
  const link = useLinkedCoin(initialCoin);
  const selected = link.coin;
  const initial = withCoinPrecision(INITIAL, selected);
  const [stored, setDraft] = useVestingAccountState(owner, initial, true);
  const [coin, setCoin] = useVestingAccountState<WalletCoinView | null>(owner, selected, true);
  const draft = withCoinPrecision(stored, coin);
  const [review, setReview] = useVestingAccountState<CreationReviewState | null>(owner, null);
  const [preparing, setPreparing] = useVestingAccountState(owner, false);
  const [pendingReview, setPendingReview] = useVestingAccountState<CreationReviewState | null>(owner, null);
  const [checking, setChecking] = useVestingAccountState(owner, false);
  const [error, setError] = useVestingAccountState<string | null>(owner, null);
  /** A no in the wallet: a calm status line in the review, never an error. */
  const [cancelled, setCancelled] = useVestingAccountState<string | null>(owner, null);
  const [receipt, setReceipt] = useVestingAccountState<CreationReceipt | null>(wallet.wallet, null);
  const [submitted, setSubmitted] = useState(false);
  const previousWallet = useRef(wallet.wallet);
  const currentWallet = useRef(wallet.wallet);
  const draftRevision = useRef(0);
  const [walletNotice, setWalletNotice] = useState<string | null>(null);
  useEffect(() => {
    currentWallet.current = wallet.wallet;
    if (previousWallet.current && previousWallet.current !== wallet.wallet) {
      setReview(null);
      setWalletNotice(
        "Connected wallet changed. Your entered addresses have been kept; review them before continuing.",
      );
    }
    previousWallet.current = wallet.wallet;
  }, [wallet.wallet, setReview]);
  function finish(result: CreationReviewState["attempt"]) {
    if (result.state === "submitted" || (result.state === "confirmed" && !result.schedule_id)) {
      if (review) setPendingReview({ ...review, attempt: result });
      return;
    }
    if (wallet.wallet) forgetCreation(wallet.wallet, result);
    setReceipt(null);
    setPendingReview(null);
    setReview(null);
    if (result.state === "failed") throw new Error("Creation failed. No vesting was created. Network gas may still have been charged.");
    if (currentOwner.current !== owner) return;
    const path = vestingPath(result.schedule_id!);
    toast("Vesting created", {
      sub: "Your public schedule link is ready.",
      href: path,
      link: "View vesting",
    });
    router.push(path);
  }
  const restoreCreation = useEffectEvent((saved: CreationReceipt, active: () => boolean) => {
    void wallet.refresh(saved).then(result => {
      if (active()) finish(result);
    }).catch(error => {
      if (active()) setError(error instanceof Error ? error.message : "Check the previous creation.");
    }).finally(() => { if (active()) setChecking(false); });
  });
  useEffect(() => {
    if (!wallet.wallet) return;
    const saved = pendingCreation(wallet.wallet);
    setReceipt(saved);
    if (!saved) return;
    let active = true;
    setChecking(true);
    restoreCreation(saved, () => active);
    return () => { active = false; };
  }, [wallet.wallet, owner, setChecking, setReceipt]);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  function touch(field: string) {
    setTouched((previous) => new Set([...previous, field]));
  }
  const selectedBalance = useWalletCoinBalance(wallet.wallet, coin?.coinType ?? "", !!coin);
  const balance = coin && selectedBalance.status === "ready"
    ? { ...coin, atoms: selectedBalance.atoms, amount: atomsValue(selectedBalance.atoms, coin.decimals) ?? 0 }
    : null;
  function update(patch: Partial<CreationInput>) {
    if (pendingReview) return;
    draftRevision.current++;
    setReview(null);
    setError(null);
    setCancelled(null);
    setDraft((previous) => ({ ...previous, ...patch }));
  }
  function chooseCoin(selected: WalletCoinView) {
    setCoin(selected);
    // Amounts stay visible when changing precision; validation never truncates them.
    update({ coinType: selected.coinType, decimals: selected.decimals });
  }
  const issue = creationIssue(
    draft,
    coin,
    balance?.atoms ?? null,
    true,
  );
  async function prepare(event: FormEvent) {
    event.preventDefault();
    if (pendingReview) {
      setReview(pendingReview);
      return;
    }
    if (checking) return;
    const saved = wallet.wallet && pendingCreation(wallet.wallet);
    if (saved) {
      setReceipt(saved);
      setChecking(true);
      await reportVestingAction(async () => finish(await wallet.refresh(saved)), setError, () => setChecking(false));
      return;
    }
    setReceipt(null);
    setSubmitted(true);
    if (preparing || !wallet.viewer.signedIn) return;
    if (!coin) {
      document.getElementById("vesting-coin")?.focus();
      return;
    }
    if (!balance) return;
    const currentIssue = creationIssue(
      draft,
      coin,
      balance.atoms,
      true,
    );
    if (currentIssue) {
      document.getElementById(`vesting-${currentIssue.field}`)?.focus();
      return;
    }
    setError(null);
    setCancelled(null);
    setPreparing(true);
    const revision = draftRevision.current;
    await reportVestingAction(
      async () => {
        const intent = createIntent(draft);
        const attempt = await wallet.prepare(intent);
        if (revision !== draftRevision.current) return;
        if (currentWallet.current !== wallet.wallet || currentOwner.current !== owner) {
          throw new Error(
            "Your connected wallet changed. Review again with the current wallet.",
          );
        }
        setReview({ intent, attempt, coin, sender: wallet.wallet });
      },
      setError,
      () => setPreparing(false),
    );
  }
  async function confirm() {
    if (!review) return;
    if (pendingReview) {
      setChecking(true);
      setError(null);
      await reportVestingAction(
        async () => finish(await wallet.refresh(pendingReview.attempt)),
        setError,
        () => setChecking(false),
      );
      return;
    }
    if (!review.sender || review.sender !== wallet.wallet) {
      setReview(null);
      setError(
        "Your connected wallet changed. Review again with the current wallet.",
      );
      return;
    }
    const latestIssue = creationIssue(draft, coin, null);
    if (latestIssue) {
      setReview(null);
      setSubmitted(true);
      requestAnimationFrame(() =>
        document.getElementById(`vesting-${latestIssue.field}`)?.focus(),
      );
      return;
    }
    setError(null);
    setCancelled(null);
    await reportVestingAction(async () => {
      const result = await wallet.execute(review.attempt, () => {
        recordCreation(review.sender!, review.attempt);
      }).catch((caught: unknown) => {
        if (caught instanceof VestingSubmissionPendingError) setPendingReview(review);
        if (caught instanceof VestingReviewRequiredError) {
          forgetCreation(review.sender!, review.attempt);
          setReview(null);
          setReceipt(pendingCreation(review.sender!));
        }
        throw caught;
      });
      finish(result);
    }, setError, undefined, setCancelled);
  }
  return {
    wallet,
    draft,
    update,
    coin,
    linking: link.linking,
    linkFailed: link.failed,
    chooseCoin,
    hidden,
    balance,
    selectedBalance,
    issue: issue && (submitted || touched.has(issue.field)) ? issue : null,
    submitted,
    touch,
    review,
    setReview,
    preparing,
    pending: pendingReview !== null || !!receipt,
    receipt,
    checking,
    prepare,
    confirm,
    error,
    cancelled,
    walletNotice,
  };
}
type CreationForm = ReturnType<typeof useCreationForm>;

export function CreateVesting({ initialCoin }: Readonly<{ initialCoin?: string }>) {
  const form = useCreationForm(initialCoin);
  return (
    <div className={clsx(styles.page, createStyles.page)}>
      <PageHeader title="Create vesting" />
      <form
        className={createStyles.layout}
        onSubmit={(event) => void form.prepare(event)}
        noValidate
      >
        <fieldset
          className={createStyles.fields}
          disabled={form.preparing || form.wallet.busy || form.pending || form.checking || form.linking}
        >
          {form.walletNotice ? <p role="status">{form.walletNotice}</p> : null}
          <CoinAmountFields form={form} />
          <RecipientFields form={form} />
          <ScheduleFields form={form} />
          <CancellationFields form={form} />
        </fieldset>
        <aside className={clsx("card", createStyles.summary)}>
          <div className={createStyles.summaryContent}>
            <LiveSummary
              draft={form.draft}
              coin={form.coin}
            />
          </div>
          <div className={createStyles.reviewAction}>
            {form.receipt ? <p role="status">Previous creation awaiting confirmation · {form.receipt.digest}</p> : <CreationGas form={form} />}
            {form.error && !form.review ? (
              <p className={styles.error} role="alert">
                {form.error}
              </p>
            ) : null}
            <CreationAction form={form} />
          </div>
        </aside>
      </form>
      <CreationReview
        review={form.review}
        setReview={form.setReview}
        wallet={{ busy: form.wallet.busy || form.checking, phase: form.checking ? "Checking transaction status" : form.wallet.phase }}
        pending={form.pending}
        confirm={form.confirm}
        error={form.error}
        cancelled={form.cancelled}
      />
      {form.wallet.node}
    </div>
  );
}

function CreationAction({ form }: Readonly<{ form: CreationForm }>) {
  if (form.wallet.viewer.sessionPending) return <KitButton disabled variant="primary"><SkeletonLine label="Restoring your session" /></KitButton>;
  if (!form.wallet.viewer.signedIn) return <SignInLink variant="primary" />;
  return <KitButton
    variant="primary" block size="lg"
    id="vesting-review"
    disabled={form.preparing || form.checking || form.wallet.busy || (!!form.coin && !form.balance && !form.pending)}
    type="submit"
  >
    <LoadingIndicator label="Preparing and simulating vesting" loading={form.preparing}>
      {form.pending ? "Check transaction status" : form.error ? "Retry preparation" : "Review vesting"}
    </LoadingIndicator>
  </KitButton>;
}

function CreationGas({ form }: Readonly<{ form: CreationForm }>) {
  if (form.wallet.walletLoading) return <p><SkeletonLine label="Checking network fee" /></p>;
  return <p>Network gas is paid by Blast.</p>;
}

function FieldError({
  form,
  field,
}: Readonly<{ form: CreationForm; field: string }>) {
  return form.issue?.field === field ? (
    <span className={createStyles.fieldError} id={`vesting-${field}-error`}>
      {form.issue.message}
    </span>
  ) : null;
}
function fieldProps(form: CreationForm, field: string) {
  return {
    onBlur: () => form.touch(field),
    id: `vesting-${field}`,
    "aria-invalid": form.issue?.field === field || undefined,
    "aria-describedby":
      form.issue?.field === field ? `vesting-${field}-error` : undefined,
  };
}

function CoinAmountFields({ form }: Readonly<{ form: CreationForm }>) {
  const { coin } = form;
  const [open, setOpen] = useState(false);
  return (
    <section
      className={createStyles.section}
      aria-labelledby="vesting-coin-title"
    >
      <div className={createStyles.sectionHeading}>
        <span className={createStyles.number}>1</span>
        <h2 id="vesting-coin-title">Coin & amount</h2>
      </div>
      <label htmlFor="vesting-coin">Coin</label>
      <DisclosureButton
        aria-label={coin ? `Change coin, ${coin.symbol}` : "Select coin"}
        aria-haspopup="dialog"
        aria-invalid={form.issue?.field === "coin" || undefined}
        aria-describedby={
          form.issue?.field === "coin" ? "vesting-coin-error" : undefined
        }
        className={createStyles.coinSelect}
        id="vesting-coin"
        onClick={() => setOpen(true)}
        type="button"
      >
        {coin ? <CoinIdentity showInitial coin={coin} /> : form.linking ? <SkeletonLine label="Resolving coin details" /> : <span>Select coin</span>}

      </DisclosureButton>
      <FieldError form={form} field="coin" />
      {form.linkFailed && !coin ? <span className={createStyles.fieldError}>The linked coin could not load. Select it to continue.</span> : null}
      <AmountField form={form} />
      {coin?.metadataAvailable === false ? (
        <p>
          Metadata unavailable · enter whole atomic units.
        </p>
      ) : null}
      <CoinDetails form={form} />
      <VestingCoinPicker
        open={open}
        onClose={() => setOpen(false)}
        form={form}
      />
    </section>
  );
}
function AmountField({ form }: Readonly<{ form: CreationForm }>) {
  const { draft, coin, balance, update } = form;
  return (
    <>
      <label htmlFor="vesting-total">Amount to lock</label>
      <FieldGroup size="lg" className={createStyles.amountField}>
        <TextField
          {...fieldProps(form, "total")}
          autoComplete="off"
          inputMode="decimal"
          {...decimalFieldProps((total) => update({ total }))}
          placeholder="0.00"
          value={draft.total}
        />
        <span>
          {coin?.metadataAvailable === false ? "atoms" : coin?.symbol}
        </span>
      </FieldGroup>
      <div className={createStyles.amountFooter}>
        <AvailableBalance form={form} />{" "}
        <div className={createStyles.portions} role="group" aria-label="Amount shortcuts">
          {([25, 50, 75] as const).map((percent) => {
            const atoms =
              coin && balance
                ? vestingPortionAtoms(
                    coin.coinType,
                    balance.atoms,
                    percent,
                    true,
                  )
                : ZERO_ATOMS;
            return (
              <KitButton
                variant="line" size="sm"
                disabled={atoms === ZERO_ATOMS}
                key={percent}
                onClick={() =>
                  update({
                    total: formatVestingAmount(atoms, coin?.decimals ?? 0),
                  })
                }
                type="button"
              >
                {percent}%
              </KitButton>
            );
          })}
          <KitButton
            variant="line" size="sm"
            disabled={
              !coin ||
              !balance ||
              maxVestingAtoms(
                coin.coinType,
                balance.atoms,
                true,
              ) === ZERO_ATOMS
            }
            onClick={() => {
              if (coin && balance)
                update({
                  total: formatVestingAmount(
                    maxVestingAtoms(
                      coin.coinType,
                      balance.atoms,
                      true,
                    ),
                    coin.decimals,
                  ),
                });
            }}
            type="button"
          >
            Max
          </KitButton>
        </div>
      </div>
      <FieldError form={form} field="total" />
    </>
  );
}
function AvailableBalance({ form }: Readonly<{ form: CreationForm }>) {
  const { selectedBalance } = form;
  let content;
  if (form.wallet.walletLoading)
    content = <span aria-label="Restoring your wallet" role="status"><SkeletonText>Available balance</SkeletonText></span>;
  else if (form.wallet.walletError)
    content = <span role="alert">Your wallet could not load. <KitButton variant="text" size="sm" onClick={() => void form.wallet.retryWallet()}>Retry</KitButton></span>;
  else if (!form.wallet.viewer.signedIn)
    content = <span>Sign in to see your available balance.</span>;
  else if (!form.wallet.wallet)
    content = <span>Wallet unavailable.</span>;
  else if (!form.coin) content = null;
  else if (selectedBalance.status === "loading")
    content = (
      <span aria-label="Loading your balances" role="status">
        <SkeletonText>Available balance</SkeletonText>
      </span>
    );
  else if (selectedBalance.status === "unavailable")
    content = (
      <span role="alert">
        Balances unavailable.{" "}
        <KitButton
          variant="text" size="sm"
          onClick={selectedBalance.retry ?? undefined}
          disabled={selectedBalance.retry === null}
          type="button"
        >
          Retry
        </KitButton>
      </span>
    );
  else content = <AvailableCoinBalance form={form} />;
  return <div className={createStyles.available}>{content}</div>;
}
function AvailableCoinBalance({ form }: Readonly<{ form: CreationForm }>) {
  const { coin, balance } = form;
  if (!coin) return null;
  if (form.hidden) return <span>Available <b className="num">{HIDDEN_AMOUNT}</b></span>;
  const exact = formatVestingAmount(balance ? balance.atoms : ZERO_ATOMS, coin.metadataAvailable === false ? null : coin.decimals);
  return <span role="group" aria-label={`Available: ${exact} ${coin.symbol}`}>
    Available <b className="num">{balance ? compactBalance(balance) : "0"} {coin.metadataAvailable === false ? "atoms" : coin.symbol}</b>
  </span>;
}

function CoinDetails({ form }: Readonly<{ form: CreationForm }>) {
  const { coin, balance } = form;
  const exact =
    coin && balance
      ? formatVestingAmount(
          balance.atoms,
          coin.metadataAvailable === false ? null : coin.decimals,
        )
      : null;
  return (
    <>
      {coin ? (
        <details className={createStyles.disclosure}>
          <summary>Coin details</summary>
          <dl className={clsx(styles.details, createStyles.coinDetails)}>
            <div>
              <dt>Full type</dt>
              <dd>
                <Address value={coin.coinType} />
              </dd>
            </div>
            <div>
              <dt>Decimals</dt>
              <dd>
                {coin.metadataAvailable === false
                  ? "Unknown · atomic units"
                  : coin.decimals}
              </dd>
            </div>
            {exact && !form.hidden ? (
              <div>
                <dt>Exact balance</dt>
                <dd>{exact}</dd>
              </div>
            ) : null}
          </dl>
        </details>
      ) : null}
    </>
  );
}

function compactBalance(coin: WalletCoinView) {
  return compactAmount.format(coin.amount);
}

function VestingCoinPicker({
  open,
  onClose,
  form,
}: Readonly<{ open: boolean; onClose: () => void; form: CreationForm }>) {
  const owner = form.wallet.wallet;
  const balances = useQuery({
    queryKey: ["blast", "me", "vesting-coins", owner],
    enabled: open && !!owner,
    queryFn: ({ signal }) => vestingWalletCoins(owner!, signal),
  });
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selection = useRef(0);
  function close() {
    selection.current += 1;
    setSelecting(false);
    setError(null);
    onClose();
  }
  async function pick(coin: WalletCoinView) {
    const request = ++selection.current;
    setSelecting(true);
    setError(null);
    try {
      const resolved = await resolveVestingCoin(
        coin.coinType,
        undefined,
        coin.atoms,
      );
      if (selection.current !== request) return;
      form.chooseCoin(resolved);
      close();
    } catch {
      if (selection.current === request) {
        setError(
          "Coin details could not load. Select the coin again to retry.",
        );
        setSelecting(false);
      }
    }
  }
  return (
    <KitDialog open={open} onOpenChange={next => { if (!next) close(); }}>
      <KitDialogPopup wide className={createStyles.picker}>
      <KitDialogHeader title="Select coin" />
      <p>Select any coin from your wallet or search by its full type.</p>
      {open && owner && balances.isPending ? (
        <CoinRowsLoading label="Loading your coins" count={2} typeLine />
      ) : null}
      {balances.isError ? (
        <p role="alert">
          Your coins could not load.{" "}
          <KitButton
            variant="line" size="sm"
            onClick={() => void balances.refetch()}
            type="button"
          >
            Retry
          </KitButton>
        </p>
      ) : null}
      {balances.isSuccess && balances.data.length === 0 ? (
        <p>
          No wallet coins.
        </p>
      ) : null}
      {open ? (
        <TokenPicker
          current={form.coin}
          wallet={balances.data ?? []}
          pins={[]}
          hidden={form.hidden}
          listCoins={listVestingCoins}
          onPick={(coin) => void pick(coin)}
          purpose="vesting"
          balancesKnown={!!owner && balances.isSuccess}
          balancesPending={!!owner && balances.isPending}
          quickChoices={PUBLIC_PREFERRED_COINS}
        />
      ) : null}
      {selecting ? <SkeletonLine label="Resolving coin details" /> : null}
      {error ? (
        <p className={createStyles.fieldError} role="alert">
          {error}
        </p>
      ) : null}
    </KitDialogPopup>
    </KitDialog>
  );
}

function RecipientFields({ form }: Readonly<{ form: CreationForm }>) {
  return (
    <section
      className={createStyles.section}
      aria-labelledby="vesting-recipient-title"
    >
      <div className={createStyles.sectionHeading}>
        <span className={createStyles.number}>2</span>
        <h2 id="vesting-recipient-title">Recipient</h2>
      </div>
      <WalletAddressField
        form={form}
        field="beneficiary"
        label="Recipient wallet"
        help="This address cannot change after creation."
      />
    </section>
  );
}

const SCHEDULE_KINDS = [["linear", "Linear"], ["checkpoints", "Release dates"]] as const;

function ScheduleFields({ form }: Readonly<{ form: CreationForm }>) {
  const { draft, update } = form;
  const region = useRef<HTMLDivElement>(null);
  const kinds = useRef<HTMLDivElement>(null);
  useFeedbackReveal(draft.kind, region, { duration: 180, offset: 4 });
  return (
    <section
      className={createStyles.section}
      aria-labelledby="vesting-schedule-title"
    >
      <div className={createStyles.sectionHeading}>
        <span className={createStyles.number}>3</span>
        <h2 id="vesting-schedule-title">Release schedule</h2>
        <span>All times UTC</span>
      </div>
      <div ref={kinds}>
        <Seg
          className={createStyles.segmented}
          aria-label="Release schedule"
          onValueChange={(kind) => {
            // Focus leaving the fields that are about to be replaced lands on the chosen kind.
            if (region.current?.contains(document.activeElement)) kinds.current?.querySelectorAll("button")[SCHEDULE_KINDS.findIndex(([key]) => key === kind)]?.focus({ preventScroll: true });
            update({ kind });
          }}
          items={SCHEDULE_KINDS.map(([value, label]) => ({ value, label }))}
          fit
          value={draft.kind}
        />
      </div>
      <div ref={region}>
        {draft.kind === "linear" ? (
          <div className={createStyles.regularFields}>
            <ScheduleField
              id="vesting-start"
              label="Start date"
              value={draft.start}
              onChange={(start) => update({ start })}
              onBlur={() => form.touch("start")}
              error={
                form.issue?.field === "start" ? form.issue.message : undefined
              }
            />
            <ScheduleField
              id="vesting-end"
              label="End date"
              value={draft.end}
              onChange={(end) => update({ end })}
              onBlur={() => form.touch("end")}
              error={form.issue?.field === "end" ? form.issue.message : undefined}
            />

            <label htmlFor="vesting-cliff">
              Cliff · days after start
              <TextField
                {...fieldProps(form, "cliff")}
                inputMode="numeric"
                min="0"
                onChange={(event) => update({ cliffDays: event.target.value })}
                placeholder="0"
                type="number"
                value={draft.cliffDays}
              />
              <FieldError form={form} field="cliff" />
            </label>
            <p>
              Accrued tokens become claimable at the cliff.
            </p>

      </div>
      ) : (
        <CustomReleases form={form} />
      )}
      </div>
      <FieldError form={form} field="releases" />
    </section>
  );
}

function CheckpointGenerator({ form }: Readonly<{ form: CreationForm }>) {
  const { draft, update } = form;
  const [error, setError] = useState<string | null>(null);
  function generate() {
    try {
      update({
        releases: regularCheckpointReleases(
          draft,
          amountAtoms(draft.total, draft.decimals),
        ),
      });
      setError(null);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Check the amount and dates.",
      );
    }
  }
  return (
    <details className={createStyles.disclosure}>
      <summary>Generate regular releases</summary>
      <div className={createStyles.regularFields}>
        <ScheduleField
          id="vesting-checkpoint-start"
          label="Start date"
          value={draft.start}
          onChange={(start) => update({ start })}
          onBlur={() => form.touch("start")}
        />
        <div className={createStyles.pair}>
          <label>
            Release interval
            <span>
              <SelectField
                value={draft.periodDays}
                onChange={(event) => update({ periodDays: event.target.value })}
              >
                <option value="1">Every day</option>
                <option value="7">Every 7 days</option>
                <option value="30">Every 30 days</option>
              </SelectField>
            </span>
          </label>
          <label htmlFor="vesting-periods">
            Number of releases
            <TextField
              id="vesting-periods"
              inputMode="numeric"
              min="1"
              max="256"
              type="number"
              value={draft.periods}
              onChange={(event) => update({ periods: event.target.value })}
            />
          </label>
        </div>
        <p>
          Replaces release dates and splits the amount equally.
        </p>
        <KitButton
          type="button"
          variant="line" size="sm"
          onClick={generate}
        >
          Generate releases
        </KitButton>
        {error ? (
          <p className={createStyles.fieldError} role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </details>
  );
}

function CustomReleases({ form }: Readonly<{ form: CreationForm }>) {
  const { draft, update } = form;
  const [splitError, setSplitError] = useState<string | null>(null);
  function patch(key: string, value: { date?: string; amount?: string }) {
    update({
      releases: draft.releases.map((row) =>
        row.key === key ? { ...row, ...value } : row,
      ),
    });
  }
  let scheduled = ZERO_ATOMS;
  let allocationValid = true;
  for (const row of draft.releases) {
    if (!row.amount) continue;
    try {
      scheduled += amountAtoms(row.amount, draft.decimals);
    } catch {
      allocationValid = false;
    }
  }
  let total: bigint | null = null;
  try {
    total = amountAtoms(draft.total, draft.decimals);
  } catch {
    /* Await a valid locked amount. */
  }
  const canSplit = total !== null && total >= BigInt(draft.releases.length);
  function split() {
    try {
      const amounts = splitReleaseAtoms(
        amountAtoms(draft.total, draft.decimals),
        draft.releases.length,
      );
      update({
        releases: draft.releases.map((row, index) => ({
          ...row,
          amount: formatVestingAmount(amounts[index]!, draft.decimals),
        })),
      });
      setSplitError(null);
    } catch {
      setSplitError(
        "Enter enough locked coins for at least one atomic unit per release.",
      );
    }
  }
  return (
    <div
      className={createStyles.custom}
      {...fieldProps(form, "releases")}
      tabIndex={-1}
      aria-label="Checkpoint release allocation"
    >
      <CheckpointGenerator form={form} />

      <LazyMotion features={domAnimation}>
        <AnimatePresence initial={false}>
        {draft.releases.map((row, index) => (
          <ReleaseRow key={row.key} row={row} index={index} form={form}
            patch={(value) => patch(row.key, value)}
            remove={() => {
              const rowElement = document.getElementById(`vesting-amount-${row.key}`)?.closest("[data-release-row]");
              if (rowElement?.contains(document.activeElement)) {
                const next = draft.releases[index + 1] ?? draft.releases[index - 1];
                if (next) document.getElementById(`vesting-amount-${next.key}`)?.focus({ preventScroll: true });
              }
              update({ releases: draft.releases.filter(release => release.key !== row.key) });
            }} />
        ))}
        </AnimatePresence>
      </LazyMotion>
      <div className={createStyles.rowActions}>
        <KitButton
          variant="line" size="sm"
          disabled={draft.releases.length >= 256}
          onClick={() =>
            update({
              releases: [
                ...draft.releases,
                { key: crypto.randomUUID(), date: "", amount: "" },
              ],
            })
          }
          type="button"
        >
          Add release
        </KitButton>
        <KitButton
          variant="text" size="sm"
          disabled={!canSplit}
          onClick={split}
          type="button"
        >
          Split equally
        </KitButton>
      </div>
      <div className={createStyles.allocation}>
        <span>
          Scheduled{" "}
          <b className="num">
            {allocationValid
              ? formatVestingAmount(scheduled, draft.decimals)
              : "Check amounts"}
          </b>
        </span>
        <span>
          Remaining{" "}
          <b className="num">
            {allocationValid && total !== null
              ? `${total < scheduled ? "−" : ""}${formatVestingAmount(total < scheduled ? scheduled - total : total - scheduled, draft.decimals)}`
              : "—"}
          </b>
        </span>
      </div>
      <p>
        Split equally replaces amounts and keeps dates.
      </p>
      {splitError ? (
        <p className={createStyles.fieldError} role="alert">
          {splitError}
        </p>
      ) : null}
    </div>
  );
}

/** Presence retains only the visual row; removed releases leave the draft immediately. */
function ReleaseRow({ row, index, form, patch, remove }: Readonly<{
  row: CreationInput["releases"][number];
  index: number;
  form: CreationForm;
  patch: (value: { date?: string; amount?: string }) => void;
  remove: () => void;
}>) {
  const { draft } = form;
  const present = useIsPresent();
  // react-doctor-disable-next-line react-doctor/no-hydration-branch-on-browser-global -- AnimatePresence initial={false} uses identical animate styles for SSR and hydration; preferences affect later motion.
  const immediate = instantFeedback();
  return <m.div
    className={createStyles.releaseRow}
    data-release-row=""
    inert={!present || undefined}
    aria-hidden={!present || undefined}
    initial={{ opacity: immediate ? 1 : 0, transform: immediate ? "translateY(0)" : "translateY(4px)" }}
    animate={{ opacity: 1, transform: "translateY(0)" }}
    exit={{ opacity: 0, transform: "translateY(0)", transition: { duration: immediate ? 0 : T1 / 1000 } }}
    transition={{ duration: immediate ? 0 : .18, ease: [.23, 1, .32, 1] }}
  >
    <span className={createStyles.releaseNumber}>
      Release {index + 1}
    </span>
    <ScheduleField
      id={`vesting-date-${row.key}`}
      label={`Release ${index + 1} date`}
      value={row.date}
      onChange={(date) => patch({ date })}
      onBlur={() => form.touch(`date-${row.key}`)}
      error={
        form.issue?.field === `date-${row.key}`
          ? form.issue.message
          : undefined
      }
    />
    <label htmlFor={`vesting-amount-${row.key}`}>
      Amount
      <TextField
        {...fieldProps(form, `amount-${row.key}`)}
        inputMode="decimal"
        {...decimalFieldProps((amount) => patch({ amount }))}
        placeholder="0.00"
        value={row.amount}
      />
      <FieldError form={form} field={`amount-${row.key}`} />
    </label>
    <KitButton
      aria-label={`Remove release ${index + 1}`}
      className={createStyles.remove} variant="text" size="sm"
      disabled={draft.releases.length === 1}
      onClick={remove}
      type="button"
    >
      <CloseIcon />
    </KitButton>
  </m.div>;
}

function CancellationFields({ form }: Readonly<{ form: CreationForm }>) {
  const { draft, update } = form;
  return (
    <section
      className={createStyles.section}
      aria-labelledby="vesting-cancellation-title"
    >
      <div className={createStyles.cancellationRow}>
        <div>
          <h2 id="vesting-cancellation-title">Allow cancellation</h2>
          <p>
            {draft.cancelable
              ? "Accrued funds go to the recipient. Unvested funds return to the refund wallet."
              : "Nobody can end this schedule early."}
          </p>
        </div>
        <Switch
          busy={false}
          aria-label="Allow cancellation"
          checked={draft.cancelable}
          onCheckedChange={(cancelable) => update({ cancelable })}
        />
      </div>
      <Collapse open={draft.cancelable} className={createStyles.cancellationReveal}
        focusOnClose={() => document.querySelector<HTMLElement>('[role="switch"][aria-label="Allow cancellation"]')}>
        <div className={createStyles.conditionalFields}>
          <KitButton
            className={createStyles.bothWallets} variant="line" size="sm"
            disabled={!form.wallet.wallet}
            type="button"
            onClick={() =>
              update({
                refund: form.wallet.wallet!,
                capRecipient: form.wallet.wallet!,
              })
            }
          >
            <WalletIcon /> Use my wallet for both
          </KitButton>
          <WalletAddressField
            form={form}
            field="refund"
            label="Refund wallet"
            help="Receives unvested funds if cancelled."
          />
          <WalletAddressField
            form={form}
            field="capRecipient"
            label="Who can cancel"
            help="Receives the transferable authority to cancel this schedule."
          />
          <details className={createStyles.disclosure}>
            <summary>How cancellation authority works</summary>
            <p>
              Cancellation authority transfers with the CancelCap. Claimed funds stay with the recipient.
            </p>
          </details>
        </div>
      </Collapse>
    </section>
  );
}
