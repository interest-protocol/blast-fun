"use client";

import clsx from "clsx";
import { useSyncExternalStore, type ComponentPropsWithRef, type MouseEvent } from "react";
import { PreviousIcon } from "./Icons.tsx";
import { RouteLink } from "./NavigationLink.tsx";
import { HeaderLead } from "./header-extras.tsx";
import { BoardAction } from "./kit/BoardAction.tsx";
import { useListOrigin } from "./list-restoration.ts";
import { previousPage, type Destination } from "./previous-page.ts";
import styles from "./PageBack.module.css";

// Next can commit the history entry after rendering the destination.
function subscribe(change: () => void) {
  const navigation = window.navigation;
  window.addEventListener("popstate", change);
  navigation?.addEventListener?.("currententrychange", change);
  return () => {
    window.removeEventListener("popstate", change);
    navigation?.removeEventListener?.("currententrychange", change);
  };
}

const current = () => window.location.href;
const server = () => "";

/**
 * The one way back (Jose, 2026-12-23): the arrow and the page it names, in plain words with no box.
 * `header` puts it after the helmet and a thin line; a phone's header has room for the arrow only.
 * `arrow` leaves the name to a screen reader, at the start of a row that already names the page it is on.
 */
export function BackLink({ href, label, onClick, header = false, arrow = false }: Destination & Readonly<{
  header?: boolean; arrow?: boolean; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}>) {
  const link = <RouteLink href={href} className={clsx(styles.back, arrow && styles.arrow)} data-page-return={header ? "header" : "parent"}
    aria-label={backTo(label)} onClick={onClick} prefetch={false}>
    <PreviousIcon strokeWidth="2" />{!arrow && <span>{label}</span>}
  </RouteLink>;
  return header ? <span className={styles.header}>{link}</span> : link;
}

/** The same way back inside a drawer, a sheet or a panel. Without a `label` it is the arrow alone. */
export function BackButton({ label, className, ...props }: Omit<ComponentPropsWithRef<"button">, "children" | "style"> & Readonly<{ label?: string }>) {
  return <BoardAction surface="plain" aria-label={backTo(label)} {...props} className={clsx(styles.back, !label && styles.arrow, className)}>
    <PreviousIcon strokeWidth="2" />{label && <span>{label}</span>}
  </BoardAction>;
}

function backTo(label = "Back") {
  return label === "Back" ? label : `Back to ${label}`;
}

/** The Back row above a page title, at one distance from both on every page. `label` starts with @ for a page that belongs to that person. */
export function BackBar({ href, label }: Destination) {
  return <div className={styles.bar} data-back-bar="">
    <PageBack parent={{ href, label }} fixedParent={label.startsWith("@")} />
  </div>;
}

export function PageBack({ parent, header = false, fixedParent = false, arrow = false }: Readonly<{
  parent?: Destination; header?: boolean; fixedParent?: boolean; arrow?: boolean;
}>) {
  const location = useSyncExternalStore(subscribe, current, server);
  const origin = useListOrigin(location.split(/[?#]/)[0] ?? "");
  const prior = location ? previousPage(origin, parent) : null;
  const target = fixedParent && prior?.href !== parent?.href ? parent : prior ?? parent;
  if (!target) return null;
  const back = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (target !== prior || !prior?.steps) return;
    const live = previousPage(origin, parent);
    if (live?.href !== prior.href || live.steps !== prior.steps) return;
    event.preventDefault();
    if (live.steps === 1) window.history.back();
    else window.history.go(-live.steps);
  };
  const link = <BackLink {...target} arrow={arrow} header={header} onClick={back} />;
  return header ? <HeaderLead>{link}</HeaderLead> : link;
}
