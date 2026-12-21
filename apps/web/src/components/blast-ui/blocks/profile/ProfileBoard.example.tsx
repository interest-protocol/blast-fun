import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { ActivityError, EmptyActivity, ProfileBoard, ProfileMenu, ProfilePhoneMenu, ProfileIdentity, ProfileRecord, ProfileClaimRow, ProfileSections, ProfilePositionHead, ProfilePositionRow, ProfileListEnd, ProfileListNote, ProfileSectionTitle } from "./ProfileBoard.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import { AvatarBall } from "../../kit/AvatarBall.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { EyeIcon } from "../../Icons.tsx";
import { PenIcon, ShareIcon } from "./identity-actions.tsx";

import { EXAMPLE_AVATAR } from "../home/example-avatar.ts";

const WALLET = `0x${"3c".repeat(32)}`;
const avatar = <AvatarBall decorative name="Kai" size="xl" toneKey="kai" />;
const share = <KitButton icon={<ShareIcon />} className={toolbar.action} size="sm" variant="line">Share</KitButton>;
const owner = <ProfileIdentity avatar={avatar} handle="kai" name="Kai" bio="Early on Sui" stats={<>128 followers · 12 following<span>Portfolio public</span><KitButton size="sm" variant="text" icon={<EyeIcon />}>View as public</KitButton></>}
  actions={<><KitButton icon={<PenIcon />} className={toolbar.action} size="sm" variant="line">Edit</KitButton>{share}</>}
  doors={<ProfileMenu callsign="kai" current={null} />} />;
const gain = <ProfileRecord label="Trading PnL" amount="+$18.40" tone="up" second="Realized +$21.00 · Unrealized −$2.60"
  claim={<ProfileClaimRow total="$32.00" action={<KitButton size="sm">Claims</KitButton>} />} />;
const holding = <ProfilePositionRow coin={{ key: "kite", symbol: "KITE", name: "Kite", amount: "20 KITE", value: "$52.80", gain: null, gainMissing: { note: "The purchase cost is unknown." } }} coinType={`0x${"4b".repeat(32)}::kite::KITE`} holding="20 KITE" verified />;
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "profile-board-owner", title: "Owner with a claim", frame: "both", height: 1100, render: () => <ProfileBoard label="Your profile" phoneMenu={<ProfilePhoneMenu callsign="kai" current={null} />} identity={owner}>{gain}<ProfileSections tabs="Portfolio" filter="Active wallet" /><div><ProfilePositionHead />{holding}<ProfileListEnd>One position</ProfileListEnd></div></ProfileBoard> },
  { id: "profile-board-cover", title: "Owner with a custom cover", frame: "both", height: 1100, render: () => <ProfileBoard label="Your profile" phoneMenu={<ProfilePhoneMenu callsign="kai" current={null} />} identity={owner} coverUrl={EXAMPLE_AVATAR}>{gain}</ProfileBoard> },
  { id: "profile-board-visitor", title: "Public visitor", frame: "both", height: 620, render: () => <ProfileBoard label="Kai" identity={<ProfileIdentity avatar={avatar} handle="kai" name="Kai" actions={share} />}><ProfileRecord label="Trading PnL" amount="−$18.40" tone="down" /><ActivityError title="Launches could not load" /></ProfileBoard> },
  // Was the private visitor: accounts are always public now (2026-12-18), so the id covers a long name with nothing listed yet.
  { id: "profile-board-private", title: "Visitor with a long name, nothing listed yet", frame: "both", height: 520, render: () => <ProfileBoard label="Profile" identity={<ProfileIdentity avatar={avatar} handle="verylonghandle1234" name="The longest name in this trading group" actions={share} />}><EmptyActivity title="No trades yet" /></ProfileBoard> },
  { id: "profile-board-wallet", title: "Wallet page: address byline, no account", frame: "both", height: 620, render: () => <ProfileBoard label="Wallet 0x3c3c…3c3c" identity={<ProfileIdentity avatar={<AvatarBall decorative name={WALLET} size="xl" toneKey={WALLET} />} name="0x3c3c…3c3c" byline={<CopyAddress value={WALLET} name="Copy address" copyLabel="0x3c3c…3c3c" inline />} />}><ProfileRecord label="Trading PnL" amount="+$412.08" tone="up" /><ProfileSections tabs={<ProfileSectionTitle id="example-wallet-sales">Sales</ProfileSectionTitle>} /><EmptyActivity title="No public sales yet">Sales appear here when the purchase cost is known.</EmptyActivity></ProfileBoard> },
  { id: "profile-board-phone-rewards", title: "Phone menu: Rewards open on Invites", frame: "both", height: 360, render: () => <ProfileBoard label="Your profile" phoneMenu={<ProfilePhoneMenu callsign="kai" current="#invites" />} identity={owner}>{null}</ProfileBoard> },
  { id: "profile-board-phone-settings", title: "Phone menu: Settings open", frame: "both", height: 360, render: () => <ProfileBoard label="Your profile" phoneMenu={<ProfilePhoneMenu callsign="kai" current="#settings" />} identity={owner}>{null}</ProfileBoard> },
  { id: "profile-board-busy", title: "Restoring profile", frame: "both", height: 640, render: () => <ProfileBoard busy label="Loading profile" phoneMenu={<ProfilePhoneMenu callsign="kai" current={null} />} identity={owner}><ProfileRecord label="Trading PnL" amount={null} /><ProfileListNote>Reading positions…</ProfileListNote></ProfileBoard> },
];

export default examples;
