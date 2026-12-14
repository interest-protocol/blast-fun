import { ProfileBoard, ProfileIdentity, ProfileRecord, ProfileClaimRow, ProfileSections, ProfilePositionRow, ProfileListEnd, ProfileListNote } from "./ProfileBoard.tsx";
import { AvatarBall } from "../../kit/AvatarBall.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { PenIcon, GearIcon, MailIcon, ShareIcon } from "./identity-actions.tsx";

const avatar = <AvatarBall decorative name="Kai" size="xl" toneKey="kai" />;
const share = <KitButton icon={<ShareIcon />} size="sm" variant="line">Share</KitButton>;
const owner = <ProfileIdentity avatar={avatar} handle="kai" name="Kai" bio="Early on Sui" stats="128 followers · 12 following"
  actions={<><KitButton icon={<PenIcon />} size="sm" variant="line">Edit</KitButton>{share}</>}
  doors={<><KitButton size="sm" icon={<GearIcon />} variant="text">Settings</KitButton><KitButton size="sm" icon={<MailIcon />} variant="text">Invites</KitButton><KitButton size="sm" variant="text">Claims</KitButton></>} />;
const gain = <ProfileRecord label="Trading PnL" amount="+$18.40" tone="up" second="Realized +$21.00 · Unrealized −$2.60"
  claim={<ProfileClaimRow total="$32.00" action={<KitButton size="sm">Claims</KitButton>} />} />;
const holding = <ProfilePositionRow coin={{ key: "kite", symbol: "KITE", name: "Kite", amount: "20 KITE", value: "$52.80", gain: null, gainMissing: { note: "The purchase cost is unknown." } }} holding="20 KITE" />;
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "profile-board-owner", title: "Owner with a claim", frame: "both", height: 820, render: () => <ProfileBoard label="Your profile">{owner}{gain}<ProfileSections tabs="Positions" filter="Active wallet" /><div className="k-card list">{holding}<ProfileListEnd>One position</ProfileListEnd></div></ProfileBoard> },
  { id: "profile-board-visitor", title: "Public visitor", frame: "both", height: 620, render: () => <ProfileBoard label="Kai"><ProfileIdentity avatar={avatar} handle="kai" name="Kai" actions={share} /><ProfileRecord label="Trading PnL" amount="−$18.40" tone="down" /><ProfileListNote>No other coins.</ProfileListNote></ProfileBoard> },
  { id: "profile-board-private", title: "Private visitor with a long name", frame: "both", height: 520, render: () => <ProfileBoard label="Private profile"><ProfileIdentity avatar={avatar} handle="verylonghandle1234" name="The longest name in this trading group" actions={share} /><ProfileListNote>This account is private</ProfileListNote></ProfileBoard> },
  { id: "profile-board-busy", title: "Restoring profile", frame: "both", height: 640, render: () => <ProfileBoard busy label="Loading profile">{owner}<ProfileRecord label="Trading PnL" amount={null} /><ProfileListNote>Reading positions…</ProfileListNote></ProfileBoard> },
];

export default examples;
