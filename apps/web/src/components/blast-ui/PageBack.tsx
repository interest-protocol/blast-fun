"use client";

import { useSyncExternalStore, type MouseEvent } from "react";
import { PreviousIcon } from "./Icons.tsx";
import { RouteLink } from "./NavigationLink.tsx";
import { HeaderLead } from "./header-extras.tsx";
import { listOriginHistoryState, useListOrigin } from "./list-restoration.ts";
import { isHomePath, pageLabel } from "./nav.ts";
import styles from "./PageBack.module.css";

type Destination = Readonly<{ href: string; label: string }>;
type ReturnTarget = Destination & { steps: number };

function profileLabel(url: URL) {
  if (url.hash === "#claims") return "Claims";
  if (url.hash === "#invites") return "Invites";
  if (url.hash === "#settings") return "Settings";
  if (url.pathname.endsWith("/followers")) return "Followers";
  if (url.pathname.endsWith("/following")) return "Following";
  return decodeURIComponent(url.pathname.slice(1));
}

function sourceLabel(url: URL, origin: string | null, parent?: Destination) {
  const path = url.pathname;
  if (isHomePath(path) && origin === url.href) return listOriginHistoryState().blastHomeTab ?? "Home";
  if (path === parent?.href && !url.hash && parent.label !== "Back") return parent.label;
  if (path.startsWith("/@")) return profileLabel(url);
  if (path === "/competitions") return "Competitions";
  if (path.startsWith("/competitions/")) return "Competition";
  if (path.startsWith("/coin/")) return "Coin";
  if (path.startsWith("/p/")) return "Post";
  if (path.startsWith("/vesting/")) return "Vesting";
  if (path.startsWith("/presale/")) return "Presale";
  return pageLabel(path) ?? extraPages.get(path);
}

const extraPages = new Map([
  ["/invites", "Invites"], ["/create", "Create"], ["/launch", "Launch"],
  ["/terms", "Terms"], ["/privacy", "Privacy"], ["/sign-in", "Sign in"],
]);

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

function destination(url: string, origin: string | null, steps: number, parent?: Destination) {
  const from = new URL(url);
  if (from.origin !== window.location.origin || from.pathname.startsWith("//")) return null;
  if (from.pathname === window.location.pathname) return undefined;
  const label = sourceLabel(from, origin, parent);
  return label ? { label, href: from.pathname + from.search + from.hash, steps } : null;
}

/** Skip in-page changes (chart, sheet or tab). Never traverse past an unknown origin. */
export function previousPage(origin: string | null, parent?: Destination): ReturnTarget | null {
  try {
    const nav = window.navigation;
    if (!nav) {
      // A referrer alone can be from a new tab. Link to it without popping history.
      const steps = origin && window.history.length > 1 ? 1 : 0;
      return destination(origin ?? document.referrer, origin, steps, parent) ?? null;
    }
    const entries = nav.entries();
    const index = nav.currentEntry?.index ?? 0;
    for (let steps = 1; steps <= index; steps++) {
      const entry = entries[index - steps];
      if (!entry?.url) return null;
      if (entry.sameDocument === false && entry.url !== origin && entry.url !== document.referrer) return null;
      const target = destination(entry.url, origin, steps, parent);
      if (target !== undefined) return target;
    }
  } catch { /* Invalid links and restricted history use the page's own parent. */ }
  return null;
}

export function BackLink({ href, label, onClick, header = false }: Destination & Readonly<{
  header?: boolean; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}>) {
  return <RouteLink href={href} className={styles.link} data-page-return={header ? "header" : "parent"}
    aria-label={label === "Back" ? label : `Back to ${label}`} onClick={onClick} prefetch={false}>
    <PreviousIcon strokeWidth="2" /><span>{label}</span>
  </RouteLink>;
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
