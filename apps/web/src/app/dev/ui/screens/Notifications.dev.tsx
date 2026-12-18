"use client";

import { useState } from 'react';
import { CreatorCapsNotice } from '#web/components/blast-ui/blocks/profile/CreatorCaps.tsx';
import { UnlockLinks } from '#web/components/blast-ui/blocks/vesting/UnlockLinks.tsx';
import { row } from '#web/components/blast-ui/blocks/vesting/example-data.ts';
import { SignInLink } from '#web/components/social/SignInGate.tsx';
import { NotificationsView, type NotificationsViewProps } from '#web/components/social/notifications/NotificationsView.tsx';
import type { SocialNotification } from '@blast/core/web/contracts/notifications.ts';

const nowMs = new Date(2026, 11, 16, 15).getTime();
const day = 86_400_000;
const caps = <CreatorCapsNotice callsign="nova" coins={[{ coin: '0x2::joey::JOEY', launchId: 'joey', symbol: 'JOEY', iconUrl: null }]} />;
const actor = { callsign: 'mira', display_name: 'Mira Chen', avatar_url: null, verified: false };
const coin = { coin_key: 'alon', name: 'Alon', symbol: 'ALON', icon_url: '' };
const nogas = { presale_id: 'nogas', name: 'Nogas', symbol: 'NOGAS', icon_url: '' };
const rows: readonly (readonly [SocialNotification['kind'], string, string, number, (typeof actor | null)?, (typeof coin | null)?])[] = [
  ['follow', 'Mira sold $45 of Joey', '', 19, actor, { ...coin, coin_key: 'joey', name: 'Joey', symbol: 'JOEY' }],
  ['graduated', 'Alon bonded', 'Now trading on Cetus', 20, null, coin],
  ['fill', 'Alon reached 92% of its bonding target', '', 22, null, coin],
  ['follow', 'Mira bought $110 of Alon', '', 22, actor, coin],
  ['claim', 'Claims are open for Nogas', 'Your NOGAS are ready', 22],
  ['soon', 'Last hour for Nogas', 'You have 26.51 USDSUI in · Trading', 23],
  ['fill', 'Nogas passed 500 backers', 'You have 26.51 USDSUI in · 2 hours remained when sent', 23],
  ['follow', 'Mira bought $20 of Alon', '', 25, actor, coin],
  ['call_up', 'ALON is up 100% since your call', '', 26, null, coin],
];
const items = rows.map(([kind, title, sub, days, actor = null, coin = null], i) => ({
  id: String(10 - i), kind, title, sub, actor, coin, read: true, href: coin ? '/coin/' + coin.coin_key : '/presale/nogas', presale: coin ? null : nogas, occurred_at_ms: nowMs - days * day,
})) satisfies readonly SocialNotification[];

type ViewState = Pick<NotificationsViewProps, 'mode'> & Partial<Omit<NotificationsViewProps, 'mode' | 'nowMs'>>;
const ages = [2 * 60_000, 48 * 60_000, 5 * 3_600_000, day, 3 * day];
const mixed = items.map((item, index) => ages[index] ? { ...item, occurred_at_ms: nowMs - (ages[index] ?? 0) } : item);
const unread = [
  { ...items[0]!, read: false, occurred_at_ms: nowMs - 60000, title: 'AReallyLongUnbrokenTraderNameForMobileLayouts sold $2,100 of Joey' },
  ...items.slice(1),
];
// What a followed person or a followed coin's dev does, one row per event (2026-12-18).
const ferro = { coin_key: 'ferro', name: 'Ferro', symbol: 'FERRO', icon_url: '' };
const coinActions = ([
  ['The dev sold $900 of Ferro', '', null],
  ['Mira claimed 12.5 SUI in creator fees from Ferro', 'Ferro’s dev', actor],
  ['The dev claimed the creator caps of Ferro', '', null],
  ['A wallet locked 1.2M FERRO in vesting', '', null],
  ['Mira claimed 50,000 FERRO from vesting', '', actor],
  ['Mira airdropped 1M FERRO to 25 wallets', '', actor],
  ['The dev sent 3M FERRO to another wallet', '', null],
  ['Mira launched Ferro', '', actor],
] as const).map(([title, sub, who], i) => ({
  id: String(100 - i), kind: 'follow' as const, title, sub, actor: who, coin: ferro, presale: null, read: i > 2, href: '/coin/ferro', occurred_at_ms: nowMs - (i + 1) * 9 * 60_000,
})) satisfies readonly SocialNotification[];

const states = {
  'new-this-visit': { mode: 'list', creatorCaps: caps, items: mixed, newIds: new Set(['10', '9']) },
  'history': { mode: 'list', creatorCaps: caps, items: mixed },
  'older-only': { mode: 'list', items },
  'older-with-reminder': { mode: 'list', creatorCaps: caps, items },
  'unread': { mode: 'list', items: unread },
  'coin-actions': { mode: 'list', items: coinActions },
  'loading': { mode: 'loading' },
  'loading-older': { mode: 'list', items: mixed.slice(0, 5), hasMore: true, loadingMore: true },
  'creator-only': { mode: 'empty', creatorCaps: caps },
  'unlocks': { mode: 'empty', unlocks: <UnlockLinks rows={[row]} /> },
  'empty': { mode: 'empty' },
  'visitor': { mode: 'visitor', signIn: <SignInLink variant="primary" /> },
  'setup': { mode: 'no-account' },
} satisfies Record<string, ViewState>;

/** One fixed state of the notifications list. */
export function NotificationsScreen({ state }: Readonly<{ state: keyof typeof states }>) {
  return <NotificationsView items={[]} nowMs={nowMs} {...states[state]} />;
}

/** A failed read; Try again shows the list. */
export function NotificationsRetry() {
  const [failed, setFailed] = useState(true);
  return <NotificationsView items={failed ? [] : mixed} mode={failed ? 'error' : 'list'} nowMs={nowMs} onRetry={() => setFailed(false)} />;
}
