import Link from "next/link";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { ActivityError, EmptyActivity, ProfileBoard, ProfileMenu, ProfilePhoneMenu, ProfileIdentity, ProfileRecord, RecordBest } from "./ProfileBoard.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";
import { AvatarBall } from "../../kit/AvatarBall.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { Tile } from "../../kit/Tile.tsx";
import { EXAMPLE_AVATAR } from "../home/example-avatar.ts";
import { large } from "./example-pnl.ts";
import { ExamplePositions } from "./PositionList.example.client.tsx";
import { ProfileLinks } from "./ProfileLinks.tsx";
import { gone, wide } from "./PositionList.example.tsx";
import { ExampleAddress, ExampleWallets } from "./ProfileWallets.example.client.tsx";
import { ExampleRecord } from "./ProfileRecordCard.example.client.tsx";

const WALLET = `0x${"3c".repeat(32)}`;
const avatar = <AvatarBall decorative name="Kai" size="xl" toneKey="kai" />;
const button = (label: string) => <KitButton className={toolbar.action} size="lg" variant="line">{label}</KitButton>;
const stats = <><Link href="/crew/kai/followers"><b>128</b> followers</Link><Link href="/crew/kai/following"><b>12</b> following</Link></>;
const x = <ProfileLinks x="kai_trades" />;
const everywhere = <ProfileLinks links={{ telegram: "kai_moreno", youtube: "@kai", pump: "kai", fomo: "kai" }} x="kai_trades" />;
const bio = "Launchpad coins under $1M with real holders. I hold winners and cut fast.";
const own = { avatar, handle: "kai", name: "Kai", links: everywhere, stats, bio,
  actions: <>{button("Edit")}{button("Share")}{button("Preview")}</>, doors: <ProfileMenu callsign="kai" current={null} /> };
const owner = <ProfileIdentity {...own} address={<ExampleAddress count={7} />} wallets={<ExampleWallets count={7} />} />;
const visit = <><KitButton data-main="" size="lg" variant="primary">Follow</KitButton>{button("Share")}</>;
const best = <RecordBest trades={[
  { key: "kite", symbol: "KITE", mark: <Tile decorative size="xs" symbol="KITE" toneKey="kite" />, text: "+$12.00", tone: "up" },
  { key: "nova", symbol: "NOVA", mark: <Tile decorative size="xs" symbol="NOVA" toneKey="nova" />, text: "−$30.40", tone: "down" },
]} />;
const phoneMenu = <ProfilePhoneMenu callsign="kai" current={null} />;

const examples: KitExample[] = [
  { id: "profile-board-owner", title: "Your page: many wallets, a bio and positions", frame: "both", height: 1100, render: () => <ProfileBoard label="Your profile" phoneMenu={phoneMenu} identity={owner}><ExampleRecord claimable={null} record={large} /><ExamplePositions sold={gone} coins={wide} opens /></ProfileBoard> },
  { id: "profile-board-cover", title: "Your page with a cover and a claim", frame: "both", height: 1100, render: () => <ProfileBoard label="Your profile" phoneMenu={phoneMenu} identity={owner} coverUrl={EXAMPLE_AVATAR}><ExampleRecord /></ProfileBoard> },
  { id: "profile-board-new", title: "Your page before the first trade", frame: "both", height: 1100, render: () => <ProfileBoard label="Your profile" phoneMenu={phoneMenu} identity={<ProfileIdentity {...own} links={null} bio={null} address={<ExampleAddress count={1} />} />}><ExampleRecord claimable={null} record={{ ...large, assets: [], totals: { total_usd: null, realized_usd: null, unrealized_usd: null } }} /><ExamplePositions coins={[]} /></ProfileBoard> },
  { id: "profile-board-visitor", title: "Public visitor", frame: "both", height: 620, render: () => <ProfileBoard label="Kai" identity={<ProfileIdentity avatar={avatar} handle="kai" name="Kai" bio={bio} links={x} stats={stats} actions={visit} address={<ExampleAddress count={2} />} wallets={<ExampleWallets count={2} />} mutuals="Followed by Mira, Theo, Ana and others you follow" />}><ProfileRecord label="PnL · All time" amount="−$18.40" change="−4.3%" tone="down" aside={best} /><ActivityError title="Launches could not load" /></ProfileBoard> },
  // Was the private visitor: accounts are always public now (2026-12-18), so the id covers a long name with nothing listed yet.
  { id: "profile-board-private", title: "Visitor with a long name, nothing listed yet", frame: "both", height: 520, render: () => <ProfileBoard label="Profile" identity={<ProfileIdentity avatar={avatar} handle="verylonghandle1234" name="The longest name in this trading group" actions={visit} />}><EmptyActivity title="No trades yet" /></ProfileBoard> },
  { id: "profile-board-wallet", title: "Wallet page: address byline, no account", frame: "both", height: 620, render: () => <ProfileBoard label="Wallet 0x3c3c…3c3c" identity={<ProfileIdentity avatar={<AvatarBall decorative name={WALLET} size="xl" toneKey={WALLET} />} name="0x3c3c…3c3c" byline={<CopyAddress value={WALLET} name="Copy address" copyLabel="0x3c3c…3c3c" inline />} />}><ProfileRecord label="PnL · All time" amount="+$412.08" tone="up" /><EmptyActivity title="No trades yet" /></ProfileBoard> },
  { id: "profile-board-phone-rewards", title: "Phone menu: Rewards open on Invites", frame: "both", height: 360, render: () => <ProfileBoard label="Your profile" phoneMenu={<ProfilePhoneMenu callsign="kai" current="#invites" />} identity={owner}>{null}</ProfileBoard> },
  { id: "profile-board-phone-settings", title: "Phone menu: Settings open", frame: "both", height: 360, render: () => <ProfileBoard label="Your profile" phoneMenu={<ProfilePhoneMenu callsign="kai" current="#settings" />} identity={owner}>{null}</ProfileBoard> },
  { id: "profile-board-busy", title: "Restoring profile", frame: "both", height: 900, render: () => <ProfileBoard busy label="Loading profile" phoneMenu={phoneMenu} identity={<ProfileIdentity {...own} address={<ExampleAddress count={0} pending />} />}><ExampleRecord loading /></ProfileBoard> },
];

export default examples;
