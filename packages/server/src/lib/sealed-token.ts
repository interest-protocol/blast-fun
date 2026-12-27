import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";

import { MINIMUM_SECRET_LENGTH } from "@blast/core/lib/config/secret.ts";

/** A key for one purpose, from the secret every instance shares, so what one instance seals opens on any other. */
export function sealingKey(pepper: string, purpose: string): Buffer {
  if (pepper.length < MINIMUM_SECRET_LENGTH) throw new Error("RATE_LIMIT_SUBJECT_PEPPER must be at least 32 characters.");
  return Buffer.from(hkdfSync("sha256", pepper, Buffer.alloc(0), purpose, 32));
}

/** JSON the client can carry and neither read nor change (AES-256-GCM). */
export function sealToken(key: Buffer, prefix: string, value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(deflateRawSync(Buffer.from(JSON.stringify(value)))), cipher.final()]);
  return `${prefix}${Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url")}`;
}

/** What `sealToken` sealed, or null for anything this key did not: malformed, edited, from another key, or too long. */
export function openToken(key: Buffer, prefix: string, token: string, maxLength: number): unknown {
  if (typeof token !== "string" || !token.startsWith(prefix) || token.length > maxLength) return null;
  const raw = token.slice(prefix.length);
  if (!/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  const bytes = Buffer.from(raw, "base64url");
  if (bytes.length < 12 + 16 + 1) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(bytes.length - 16));
    const plain = Buffer.concat([decipher.update(bytes.subarray(12, bytes.length - 16)), decipher.final()]);
    return JSON.parse(inflateRawSync(plain, { maxOutputLength: 64 * 1_024 }).toString("utf8")) as unknown;
  } catch {
    return null;
  }
}
