export const AUTH_COOKIE_NAME = "yanxue_auth";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

interface SessionPayload {
  sub: string;
  username: string;
  displayName: string;
  role: "admin" | "user";
  iat: number;
  exp: number;
}

export interface PublicAuthUser {
  username: string;
  displayName: string;
  role: "admin" | "user";
}

const textEncoder = new TextEncoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function encodeJson(value: unknown): string {
  return bytesToBase64Url(textEncoder.encode(JSON.stringify(value)));
}

function decodeJson<T>(value: string): T | null {
  try {
    return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value))) as T;
  } catch {
    return null;
  }
}

function authSecret(): string | null {
  return process.env.AUTH_SECRET || process.env.AUTH_ADMIN_PASSWORD_HASH || null;
}

async function hmacSha256(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, textEncoder.encode(value));
  return bytesToBase64Url(new Uint8Array(signature));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createSessionToken(user: PublicAuthUser): Promise<string> {
  const secret = authSecret();
  if (!secret) throw new Error("AUTH_SECRET 未配置");
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    sub: user.username,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    iat: now,
    exp: now + SESSION_MAX_AGE_SECONDS,
  };
  const body = encodeJson(payload);
  const signature = await hmacSha256(body, secret);
  return `${body}.${signature}`;
}

export async function verifySessionToken(token: string | undefined | null): Promise<PublicAuthUser | null> {
  const secret = authSecret();
  if (!token || !secret) return null;
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;
  const expected = await hmacSha256(body, secret);
  if (!safeEqual(signature, expected)) return null;
  const payload = decodeJson<SessionPayload>(body);
  if (!payload || typeof payload.username !== "string" || typeof payload.exp !== "number") return null;
  if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
  return {
    username: payload.username,
    displayName: payload.displayName || payload.username,
    role: payload.role === "admin" ? "admin" : "user",
  };
}
