import { createHash, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";
import { pool } from "./db.js";

const key = () => {
  const raw = process.env.TOKEN_ENCRYPTION_KEY ?? "";
  if (!/^[a-f0-9]{64}$/i.test(raw)) throw new Error("TOKEN_ENCRYPTION_KEY must be 64 hex characters");
  return Buffer.from(raw, "hex");
};

export function hashApiKey(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export async function resolveUser(apiKey: string | undefined): Promise<string | null> {
  if (!apiKey) return null;
  const hash = hashApiKey(apiKey);
  const result = await pool.query("SELECT id, api_key_hash FROM app_users");
  for (const row of result.rows) {
    const a = Buffer.from(hash, "hex");
    const b = Buffer.from(row.api_key_hash, "hex");
    if (a.length === b.length && timingSafeEqual(a, b)) return row.id as string;
  }
  return null;
}

export function encryptJson(value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

export function decryptJson<T>(value: string): T {
  const [ivB64, tagB64, dataB64] = value.split(".");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8")) as T;
}
