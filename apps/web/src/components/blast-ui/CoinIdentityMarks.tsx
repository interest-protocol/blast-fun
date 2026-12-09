import { CoinPostQuantumLink } from "./CoinPostQuantumLink.tsx";
import { CoinVerifiedMark } from "./CoinVerifiedMark.tsx";

export function CoinIdentityMarks({ verified, postQuantum, community, size }: Readonly<{
  verified?: boolean;
  postQuantum?: string;
  community?: boolean;
  size?: "sm" | "md" | "lg";
}>) {
  return (
    <>
      {verified || community ? <CoinVerifiedMark size={size} community={community} /> : null}
      {postQuantum ? <CoinPostQuantumLink digest={postQuantum} size={size} /> : null}
    </>
  );
}
