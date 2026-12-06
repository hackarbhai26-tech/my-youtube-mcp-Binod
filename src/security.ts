import {
  createHash, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual
} from "node:crypto";
import { pool } from "./db.js";

function encryptionKey() {
  const raw = process.env.TOKEN_ENCRYPTION_KEY ?? "";
  if (!/^[a-f0-9]{64}$/i.test(raw)) {
    throw new Error("TOKEN_ENCRYPTION_KEY must contain exactly 64 hexadecimal characters");
  }
  return Buffer.from(raw, "hex");
}

export const hashApiKey = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export async function resolveUser(apiKey?: string): Promise<string | null> {
  if (!apiKey) return null;
  const result = await pool.query("SELECT id, api_key_hash FROM app_users");
  const candidate = Buffer.from(hashApiKey(apiKey), "hex");
  for (const row of result.rows) {
    const stored = Buffer.from(row.api_key_hash, "hex");
    if (candidate.length === stored.length && timingSafeEqual(candidate, stored)) {
      return String(row.id);
    }
  }
  return null;
}

export function encryptJson(value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"), cipher.final()
  ]);
  return [
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    encrypted.toString("base64")
  ].join(".");
}

export function decryptJson<T>(value: string): T {
  const [iv, tag, data] = value.split(".");
  if (!iv || !tag || !data) throw new Error("Stored token data is malformed");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  const plain = Buffer.concat([
    decipher.update(Buffer.from(data, "base64")), decipher.final()
  ]);
  return JSON.parse(plain.toString("utf8")) as T;
}
