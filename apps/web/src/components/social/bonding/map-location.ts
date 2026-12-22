"use client";

import { useState, useSyncExternalStore } from "react";
import { mapSearch, readMapView, type MapView } from "#web/components/blast-ui/blocks/coin/map-view.ts";
import { replaceUrl } from "#web/lib/replace-url.ts";

/** The map the address named when the reader arrived: on load, and on Back or Forward. `id` tells two arrivals apart. */
export type MapArrival = Readonly<{
  id: number; view: MapView | null;
  /** Someone else's link. The reader's own map comes back where they left the page, so only a link scrolls to it. */
  link: boolean;
}>;
const NOWHERE: MapArrival = { id: 0, view: null, link: false };
/** On a history entry whose map the reader opened here. */
const OPENED_HERE = "blastMap";

/** Reads the address on arrival and writes what is open into it. A write is never read back as an arrival. */
export function createMapLocation() {
  let current = NOWHERE;
  let shown = "";
  /** The map as it is open now, on screen or behind another tab. */
  let open: MapView | null = null;
  /** The page this map is on. Going Back to another coin changes the address before this page leaves. */
  let home = "";
  const here = () => window.location.pathname === home;
  const arrive = () => {
    const { search } = window.location;
    if (!here() || search === shown) return false;
    shown = search;
    const view = readMapView(search);
    const was = open;
    open = view;
    if (!view && !current.view && !was) return false;
    current = { id: current.id + 1, view, link: !window.history.state?.[OPENED_HERE] };
    return true;
  };
  const write = (view: MapView | null) => {
    if (!here() || (!view && !readMapView(window.location.search))) return;
    const url = new URL(window.location.href);
    url.search = mapSearch(url.search, view);
    if (url.search === window.location.search) return;
    try {
      replaceUrl(url, { [OPENED_HERE]: view !== null });
    } catch {
      // Safari refuses more than 100 changes in 30 seconds. The map works on; the next change catches the address up.
    }
    shown = window.location.search;
  };
  return {
    snapshot: () => current,
    subscribe(change: () => void) {
      const moved = () => { if (arrive()) change(); };
      home = window.location.pathname;
      window.addEventListener("popstate", moved);
      // The stored page many visitors get has no query, and a Next navigation writes its address only after rendering.
      moved();
      return () => window.removeEventListener("popstate", moved);
    },
    /** The reader opened this map, or closed it. */
    show(view: MapView | null) {
      open = view;
      write(view);
    },
    /** The map went behind another tab, or came back as it was left. */
    front: (visible: boolean) => write(visible ? open : null),
  };
}

export function useMapLocation() {
  const [place] = useState(createMapLocation);
  const arrival = useSyncExternalStore(place.subscribe, place.snapshot, () => NOWHERE);
  return { arrival, show: place.show, front: place.front };
}
