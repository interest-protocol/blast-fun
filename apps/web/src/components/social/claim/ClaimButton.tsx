"use client";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { actionClasses } from "#web/components/blast-ui/control-classes.ts";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { useCallback, useRef, type ReactNode } from "react";

import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { useToast, type ToastOptions } from "#web/components/blast-ui/Toasts.tsx";
import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { claimButtonText, claimRefusalDescription, type ClaimPath, type ClaimTarget, type ClaimView } from "./claims.ts";
import { useQuery } from "@tanstack/react-query";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSocialViewer } from "../SignInGate";
import { walletIdentityQuery, walletIdentityScope } from "../queries";
import { walletClaims } from "./claim-projection";
import { useClaimsController, type Claims } from "./use-claims.tsx";

import styles from "./ClaimButton.module.css";

/**
 * A claim's button (R3-63), wherever a sale's claim is pressed in place: the
 * sale page's side box, Portfolio's Presales and Vestings rows, "Your
 * presales". A centered indicator while it runs, `Claimed` once it
 * landed. The side box draws a refusal under it (`role="alert"`; a cancel in
 * the wallet is no failure, so it reads calm as `role="status"`); a row
 * (`small`) has no room for one, so its host toasts it. Null when the path
 * cannot claim this kind (no button). With `keepVisible`, unavailable and
 * completed actions remain visible as disabled buttons.
 */
type ClaimButtonProps = Readonly<{
  claims: Claims;
  target: ClaimTarget;
  label: string;
  ariaLabel?: string;
  describedBy?: string;
  small?: boolean;
  quiet?: boolean;
  leadingIcon?: ReactNode;
  disabled?: boolean;
  keepVisible?: boolean;
}>;

export function ClaimButton({ claims, target, keepVisible = false, ...props }: ClaimButtonProps) {
  const supported = claims.available && claims.supports(target.kind);
  if (!supported && !keepVisible) return null;
  const view = claims.view(target.key, target.vesting?.claimed, target.collection?.received);
  if (view.state === "done" && !keepVisible) {
    return <span className="num" data-claim-complete={target.kind}>{claimButtonText(view, props.label, target.kind)}</span>;
  }
  return <ClaimAction {...props} claims={claims} disabled={props.disabled || !supported} target={target} view={view} />;
}

function rewardButtonClass(small: boolean, quiet: boolean) {
  if (small) return actionClasses.smallPrimary;
  return quiet ? actionClasses.wideQuiet : actionClasses.widePrimary;
}

type ClaimActionProps = Omit<ClaimButtonProps, "keepVisible"> & Readonly<{ view: ClaimView }>;

function claimControl({ view, target, label, ariaLabel, describedBy, disabled = false, claims }: ClaimActionProps) {
  const busy = view.state === "claiming";
  const done = view.state === "done";
  const blocked = disabled || done;
  const inactive = busy || blocked;
  const progress = claimButtonText(view, label, target.kind);
  const progressLabel = ariaLabel ? `${progress} · ${ariaLabel}` : progress;
  const action = {
    "aria-label": busy || done ? progressLabel : ariaLabel,
    "aria-describedby": describedBy,
    "data-claim": done ? undefined : target.kind,
    "data-claim-complete": done ? target.kind : undefined,
    disabled: blocked,
    onClick: () => { if (!inactive) claims.run(target); },
  };
  return { busy, done, inactive, progress, progressLabel, action };
}

function ClaimAction(props: ClaimActionProps) {
  const { target, label, small = false, quiet = false, leadingIcon, view } = props;
  const { busy, done, inactive, progress, progressLabel, action } = claimControl(props);
  return (
    <>
      {target.kind === "claim_creator_caps" ? (
        <KitButton {...action} size="lg" block={!small} variant={quiet ? "default" : "primary"}
          loading={busy} loadingLabel={progressLabel}>
          {done ? progress : label}
        </KitButton>
      ) : (
        <ButtonBase
          aria-busy={busy || undefined}
          aria-disabled={inactive || undefined}
          className={rewardButtonClass(small, quiet)}
          {...action}
        >
          <LoadingIndicator label={progressLabel} loading={busy}>{done ? progress : <>{leadingIcon}{label}</>}</LoadingIndicator>
        </ButtonBase>
      )}
      {!small && <ClaimFeedback view={view} />}
    </>
  );
}

function ClaimFeedback({ view }: Readonly<{ view: ClaimView }>) {
  if (view.state !== "failed") return null;
  return view.code === "rejected" ? (
    <p className={styles.cancelled} data-claim-refusal={view.code} key="cancelled" role="status">{view.message}</p>
  ) : (
    <p className={styles.refusal} data-claim-refusal={view.code} key="refusal" role="alert">{view.message}</p>
  );
}

/**
 * The claims of one screen over `path`: after each answer `onSettled` (the
 * screen's own reads; the shell's path already invalidates the shared ones),
 * then the gate's toast for a claim that landed, with its explorer link, and
 * with `toastRefusals` the published refusal for one that did not.
 */
export function useToastedClaims(
  path: ClaimPath | undefined,
  options: Readonly<{ onSettled?: () => void; toastRefusals?: boolean; mobileTargetId?: (target: ClaimTarget) => string | undefined }> = {},
): Claims {
  const toast = useToast();
  const resultToasts = useRef(new Map<string, string>());
  const { explorer } = useDevicePrefs();
  const { onSettled, toastRefusals = false, mobileTargetId } = options;
  const settled = useCallback(
    (target: ClaimTarget, view: ClaimView, retry?: () => void) => {
      onSettled?.();
      // `placed` false: the toast floats and closes on its timer (a placed one waits for its dismiss button).
      const showResult = (title: string, result: ToastOptions, placed = true) => {
        const previous = resultToasts.current.get(target.key);
        if (previous) dismissToast(previous);
        // A previous toast can still be exiting when a fast retry settles.
        const id = `claim:${target.key}:${crypto.randomUUID()}`;
        resultToasts.current.set(target.key, id);
        toast(title, { ...result, id, mobileTargetId: placed ? mobileTargetId?.(target) : undefined });
      };
      if (view.state === "failed" && toastRefusals && view.code === "rejected") {
        // A no in the wallet is a cancel: calm, and it closes on its own. The button is still there.
        showResult("Claim cancelled", { tone: "neutral", sub: claimRefusalDescription(view.code) }, false);
      } else if (view.state === "failed" && toastRefusals) {
        const href = view.digest ? explorerTransactionUrl(explorer, view.digest) ?? undefined : undefined;
        showResult(view.digest || view.code === "claim_pending" ? "Claim awaiting confirmation" : "Claim failed", {
          tone: "error",
          sub: view.digest ? "Check your transaction on Sui before claiming again." : claimRefusalDescription(view.code),
          href,
          action: retry ? { label: "Retry", onClick: retry } : undefined,
        });
      }
      if (view.state !== "done") return;
      const href = explorerTransactionUrl(explorer, view.digest) ?? undefined;
      showResult(target.done.title, { sub: target.done.sub, href });
    },
    [explorer, onSettled, toast, toastRefusals, mobileTargetId],
  );
  return useClaimsController(path, settled);
}

/** The shell runner uses the same wallet key across Profile, Backed, sale details and Blast mode. */
export function usePresaleClaims(path: ClaimPath | undefined, options?: Parameters<typeof useToastedClaims>[1]) {
  const viewer = useSocialViewer();
  const enabled = Boolean(path?.requiresWallet && viewer.signedIn && !viewer.sessionPending);
  const identity = useQuery({
    ...walletIdentityQuery(walletIdentityScope(viewer), viewer.getAccessToken ?? (async () => null)),
    enabled,
  }, useAppQueryClient());
  const claims = useToastedClaims(path, options);
  const wallet = enabled && !identity.isError ? identity.data?.address ?? null : null;
  return {
    ...walletClaims(claims, path?.requiresWallet ? wallet : undefined),
    wallet, walletPending: enabled && identity.isPending,
    /** Asks for the wallet again; null unless its read failed or named none. */
    retryWallet: enabled && !identity.isPending && wallet === null ? () => void identity.refetch() : null,
    walletRetrying: identity.isFetching,
  };
}
