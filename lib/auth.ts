/**
 * Signed HttpOnly sessions. Personal sessions also carry an account ID and
 * version, checked against the database on protected server entry points.
 */

export const SESSION_COOKIE = "zuri_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

function secret() {
  const value = process.env.AUTH_SECRET?.trim();
  if (!value || value.length < 16) {
    throw new Error(
      "AUTH_SECRET must be set to at least 16 characters. See .env.example.",
    );
  }
  return value;
}

function adminPassword() {
  const value = process.env.AUTH_PASSWORD?.trim();
  if (!value) {
    throw new Error("AUTH_PASSWORD must be set. See .env.example.");
  }
  return value;
}

/** True when auth is configured at all — used to fail closed, never open. */
export function legacyEnabled() {
  return process.env.AUTH_DISABLE_SHARED !== "1" &&
    Boolean(process.env.AUTH_PASSWORD?.trim());
}

export function authConfigured() {
  return (process.env.AUTH_SECRET?.trim().length ?? 0) >= 16;
}

function toBase64Url(bytes: ArrayBuffer) {
  const binary = String.fromCharCode(...new Uint8Array(bytes));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sign(payload: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payload),
  );
  return toBase64Url(signature);
}

/** Length-independent comparison, so a mismatch leaks no timing signal. */
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function checkPassword(candidate: string) {
  const expected = adminPassword();
  // Hash both sides first so the comparison length never reveals the secret's.
  const [a, b] = await Promise.all([sign(candidate), sign(expected)]);
  return safeEqual(a, b);
}

export async function createSessionToken(account?: {
  id: string;
  sessionVersion: number;
  admin: boolean;
}) {
  const expiresAt = Date.now() + SESSION_MAX_AGE_SECONDS * 1000;
  const payload = account
    ? `v1:${expiresAt}:${account.id}:${account.sessionVersion}:${account.admin ? "admin" : "member"}`
    : String(expiresAt);
  return `${payload}.${await sign(payload)}`;
}

export async function readSessionToken(token: string | undefined | null) {
  if (!token) return null;

  const separator = token.lastIndexOf(".");
  if (separator <= 0) return null;

  const payload = token.slice(0, separator);
  const signature = token.slice(separator + 1);

  const personal = /^v1:(\d+):([a-z0-9]+):(\d+):(admin|member)$/.exec(payload);
  const legacy = /^\d+$/.test(payload) && legacyEnabled();
  if (!personal && !legacy) return null;
  const expiresAt = Number(personal?.[1] ?? payload);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return null;

  try {
    if (!safeEqual(signature, await sign(payload))) return null;
    return personal
      ? { kind: "personal" as const, id: personal[2], version: Number(personal[3]), admin: personal[4] === "admin" }
      : { kind: "legacy" as const, admin: true as const };
  } catch {
    return null;
  }
}
