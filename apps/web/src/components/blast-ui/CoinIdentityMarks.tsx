import { CoinPostQuantumLink } from "./CoinPostQuantumLink.tsx";
import { CoinVerifiedMark } from "./CoinVerifiedMark.tsx";

export function CoinIdentityMarks({ coinName, verified, postQuantum, community, size }: Readonly<{
  coinName: string;
  verified?: boolean;
  postQuantum?: string;
  community?: boolean;
  size?: "sm" | "md" | "lg";
}>) {
  return (
    <>
      {verified || community ? <CoinVerifiedMark size={size} community={community} /> : null}
      {postQuantum ? <CoinPostQuantumLink coinName={coinName} digest={postQuantum} size={size} /> : null}
    </>
  );
}
