"use client";

import { useSyncExternalStore, type MouseEvent } from "react";
import { PreviousIcon } from "./Icons.tsx";
import { RouteLink } from "./NavigationLink.tsx";
import { HeaderLead } from "./header-extras.tsx";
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

export function BackLink({ href, label, onClick, header = false }: Destination & Readonly<{
  header?: boolean; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}>) {
  return <RouteLink href={href} className={styles.link} data-page-return={header ? "header" : "parent"}
    aria-label={label === "Back" ? label : `Back to ${label}`} onClick={onClick} prefetch={false}>
    <PreviousIcon strokeWidth="2" /><span>{label}</span>
  </RouteLink>;
}

/** The Back row above a page title, at one distance from both on every page. `label` starts with @ for a page that belongs to that person. */
export function BackBar({ href, label }: Destination) {
  return <div className={styles.bar} data-back-bar="">
    <PageBack parent={{ href, label }} fixedParent={label.startsWith("@")} />
  </div>;
}

export function PageBack({ parent, header = false, fixedParent = false }: Readonly<{
  parent?: Destination; header?: boolean; fixedParent?: boolean;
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
  const link = <BackLink {...target} header={header} onClick={back} />;
  return header ? <HeaderLead>{link}</HeaderLead> : link;
}
