import { useState } from 'react';
import { CreatorCapsNotice } from '#web/components/blast-ui/blocks/profile/CreatorCaps.tsx';
import { UnlockLinks } from '#web/components/blast-ui/blocks/vesting/UnlockLinks.tsx';
import { row } from '#web/components/blast-ui/blocks/vesting/example-data.ts';
import { SignInLink } from '#web/components/social/SignInGate.tsx';
import { NotificationsView } from '#web/components/social/notifications/NotificationsView.tsx';

const meta = { title: 'Social/Notifications', component: NotificationsView };
export default meta;

const nowMs = new Date(2026, 11, 16, 15).getTime();
const day = 86_400_000;
const caps = <CreatorCapsNotice callsign="nova" coins={[{ coin: '0x2::joey::JOEY', launchId: 'joey', symbol: 'JOEY', iconUrl: null }]} />;
const actor = { callsign: 'mira', display_name: 'Mira Chen', avatar_url: null, verified: false };
const coin = { coin_key: 'alon', name: 'Alon', symbol: 'ALON', icon_url: null };
const items = [
  ['follow', 'Mira Chen blasted $11 into BlastOff', 'Cancelled', 19, actor],
  ['claim', 'Refunds are open for KARES', 'Your 19.25 SUI refund is ready', 20],
  ['soon', 'Last hour for KARES', 'You have 19.25 SUI in · Cancelled', 20],
  ['claim', 'Claims are open for Nogas', 'Your NOGAS are ready', 22],
  ['funded', 'Nogas is funded', '4.32× oversubscribed · trading opens on Bluefin', 22],
  ['soon', 'Last hour for Nogas', 'You have 26.51 USDSUI in · Trading', 23],
  ['fill', 'Nogas passed 500 backers', 'You have 26.51 USDSUI in · 2 hours remained when sent', 23],
  ['graduated', 'Alon graduated', 'Now trading on Cetus', 25, null, coin],
  ['call_up', 'ALON is up 100% since your call', '', 26, null, coin],
].map(([kind, title, sub, days, actor = null, coin = null], i) => ({
  id: String(10 - i), kind, title, sub, actor, coin, read: true, href: '/coin/alon', presale: null, occurred_at_ms: nowMs - days * day,
}));

const story = (mode, props = {}) => ({ args: { mode, items: [], nowMs, ...props } });
const ages = [2 * 60_000, 48 * 60_000, 5 * 3_600_000, day, 3 * day];
const mixed = items.map((item, index) => ages[index] ? { ...item, occurred_at_ms: nowMs - ages[index] } : item);
export const NewThisVisit = story('list', { creatorCaps: caps, items: mixed, newIds: new Set(['10', '9']) });
export const History = story('list', { creatorCaps: caps, items: mixed });
export const OlderOnly = story('list', { items });
export const OlderWithReminder = story('list', { creatorCaps: caps, items });
export const Unread = story('list', { items: [
  { ...items[0], read: false, occurred_at_ms: nowMs - 60000, title: 'AReallyLongUnbrokenTraderNameForMobileLayouts blasted $2,100 into BlastOff' },
  ...items.slice(1),
] });
export const Loading = story('loading');
export const LoadingOlder = story('list', { items: mixed.slice(0, 5), hasMore: true, loadingMore: true });
export const CreatorOnly = story('empty', { creatorCaps: caps });
export const Unlocks = story('empty', { unlocks: <UnlockLinks rows={[row]} /> });
export const Empty = story('empty');
export const Visitor = story('visitor', { signIn: <SignInLink variant="primary" /> });
export const Setup = story('no-account');
function RetryExample() {
  const [failed, setFailed] = useState(true);
  return <NotificationsView items={failed ? [] : mixed} mode={failed ? 'error' : 'list'} nowMs={nowMs} onRetry={() => setFailed(false)} />;
}
export const Retry = { render: () => <RetryExample /> };
