import { randomUUID } from "node:crypto";
import { exportSPKI, generateKeyPair, SignJWT } from "jose";

/** Issue short-lived test tokens for the real Privy verifier with a fresh local key. */
export async function privyTokenFixture() {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  return {
    verificationKey: await exportSPKI(publicKey),
    sign(subject: string, audience: string) {
      return new SignJWT({ sid: randomUUID() })
        .setProtectedHeader({ alg: "ES256" })
        .setIssuer("privy.io")
        .setSubject(subject)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);
    },
  };
}
