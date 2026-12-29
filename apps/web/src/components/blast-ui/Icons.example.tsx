import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { AirdropIcon, BellIcon, BoltIcon, BookIcon, BoostedIcon, BurnIcon, CameraIcon, CardIcon, ChartAreaIcon, ChartBarsIcon, ChevronDownIcon, ClockIcon, CoinCaretIcon, CoinsIcon, CollectIcon, DocIcon, DownloadIcon, ExpandIcon, FlagIcon, FollowIcon, FollowingIcon, FomoIcon, GiftIcon, GlobeIcon, HistoryIcon, HollowCandlesIcon, ImageIcon, InvitesIcon, KeyboardIcon, LeaderboardIcon, LinkIcon, LockIcon, LogOutIcon, MeasureIcon, MinusIcon, PauseIcon, PinIcon, PlayIcon, PlusIcon, PriceLineIcon, PriceTraceIcon, PumpFunIcon, RefreshIcon, RefundIcon, ReplayIcon, ReplyIcon, RocketIcon, ScheduleIcon, ShareIcon, ShieldIcon, SlidersIcon, SortIcon, SoundIcon, SoundOffIcon, TelegramIcon, TrashIcon, TrendIcon, TrendLineIcon, UploadIcon, WalletIcon, YouTubeIcon } from "./Icons.tsx";

const examples: KitExample[] = [
  { id: "coin-creator-icons", title: "Claim", frame: "both", render: () => <div><CollectIcon /> Claim</div> },
  { id: "my-coins-icon", title: "My coins", frame: "both", render: () => <div><CoinsIcon /> My coins</div> },
  { id: "coin-resource-icons", title: "Website, docs and audit", frame: "both", render: () => <div><GlobeIcon /> Website <BookIcon /> Docs <DocIcon /> Audit <LinkIcon /> Link</div> },
  { id: "boosted-icon", title: "Boosted: someone paid for the place", frame: "both", render: () => <div><BoostedIcon /> Boosted</div> },
  { id: "coin-sell-burn-icon", title: "Sell burn", frame: "both", render: () => <div><BurnIcon /> Sell burn</div> },
  { id: "thesis-action-icons", title: "Thesis actions", frame: "both", render: () => <div><LinkIcon /> Copy link <FlagIcon /> Report <TrashIcon /> Delete</div> },
  { id: "zoom-control-icons", title: "Zoom controls", frame: "both", render: () => <div><PlusIcon /> Zoom in <MinusIcon /> Zoom out</div> },
  { id: "replay-control-icons", title: "Video controls", frame: "both", render: () => <div><PlayIcon /> Play <PauseIcon /> Pause <ReplayIcon /> Play again</div> },
  { id: "schedule-symbols", title: "Schedule states and amounts", frame: "both", render: () => <>{(["firm", "risk", "canceled", "paid", "next", "send", "open", "ready", "total", "refund"] as const).map((name) => <ScheduleIcon key={name} name={name} />)}</> },
  { id: "vesting-lock-icon", title: "Closed padlock and checked shield", frame: "both", render: () => <div><LockIcon /> Locked <ShieldIcon /> Checked</div> },
  { id: "leaderboard-icon", title: "Crowned podium", frame: "both", render: () => <LeaderboardIcon /> },
  { id: "history-icon", title: "Browsing history", frame: "both", render: () => <HistoryIcon /> },
  { id: "airdrop-icon", title: "Parachute with a crate", frame: "both", render: () => <AirdropIcon /> },
  { id: "account-icons", title: "Account and settings", frame: "both", render: () => <div><BellIcon /> Signals <SlidersIcon /> Settings <InvitesIcon /> Invites <KeyboardIcon /> Shortcuts <SoundIcon /> Sound <SoundOffIcon /> Sound off <LogOutIcon /> Log out</div> },
  { id: "list-icons", title: "Lists and filters", frame: "both", render: () => <div><PlusIcon /> Launches <ChevronDownIcon /> More <CoinCaretIcon /> Pick a coin <TrendIcon /> Trending <ReplyIcon /> Theses <SortIcon /> Sort <ClockIcon /> Time <PinIcon /> Pin <PinIcon filled /> Pinned</div> },
  { id: "post-icons", title: "A post, a trade and a file", frame: "both", render: () => <div><RocketIcon /> Rocket <ShareIcon /> Share <CardIcon /> Card <UploadIcon /> Upload <DownloadIcon /> Download <ImageIcon /> Picture</div> },
  { id: "chart-window-icons", title: "The chart's size, and reading again", frame: "both", render: () => <div><ExpandIcon expanded={false} /> Expand <ExpandIcon expanded /> Shrink <RefreshIcon /> Refresh</div> },
  { id: "chart-style-icons", title: "Chart styles", frame: "both", render: () => <div><HollowCandlesIcon /> Hollow candles <ChartBarsIcon /> Bars <PriceTraceIcon /> Line <ChartAreaIcon /> Area</div> },
  { id: "chart-tool-icons", title: "Drawing on the chart, and saving it", frame: "both", render: () => <div><PriceLineIcon /> Price line <TrendLineIcon /> Trend line <MeasureIcon /> Measure <CameraIcon /> Save picture</div> },
  { id: "follow-icons", title: "Follow, and following", frame: "both", render: () => <div><FollowIcon /> Follow <FollowingIcon /> Following</div> },
  { id: "money-icons", title: "Money", frame: "both", render: () => <div><BoltIcon /> Quick Buy <GiftIcon /> Rewards <WalletIcon /> Wallet <RefundIcon /> Refund</div> },
  { id: "profile-site-icons", title: "Profile links", frame: "both", render: () => <div><TelegramIcon /> Telegram <YouTubeIcon /> YouTube <PumpFunIcon /> Pump.fun <FomoIcon /> Fomo</div> },
];

export default examples;
