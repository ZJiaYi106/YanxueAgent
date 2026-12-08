import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "crypto";
import type { ScryptOptions } from "crypto";

function scrypt(
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options?: ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keylen, options || {}, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}
const KEY_LENGTH = 64;
const DEFAULT_PARAMS = { N: 16384, r: 8, p: 1 };

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, KEY_LENGTH, DEFAULT_PARAMS);
  return [
    "scrypt",
    String(DEFAULT_PARAMS.N),
    String(DEFAULT_PARAMS.r),
    String(DEFAULT_PARAMS.p),
    salt.toString("base64url"),
    derived.toString("base64url"),
  ].join(":");
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  try {
    const parts = encoded.includes(":") ? encoded.split(":") : encoded.split("$");
    const [algorithm, nRaw, rRaw, pRaw, saltRaw, hashRaw] = parts;
    if (algorithm !== "scrypt" || !nRaw || !rRaw || !pRaw || !saltRaw || !hashRaw) return false;
    const n = Number(nRaw);
    const r = Number(rRaw);
    const p = Number(pRaw);
    if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
    const encoding = encoded.includes(":") ? "base64url" : "base64";
    const expected = Buffer.from(hashRaw, encoding);
    const actual = await scrypt(password, Buffer.from(saltRaw, encoding), expected.length, {
      N: n,
      r,
      p,
    });
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
