import { createHash, randomBytes } from "node:crypto";
import { readSessionToken } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { hashPassword, validPassword, verifyPassword } from "@/lib/passwords";

export const BILLING_MODULE = "billing";
export const normalizeEmail = (email: string) => email.trim().toLowerCase();
export const validEmail = (email: string) =>
  email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

function activeAt(now: Date) {
  return {
    disabledAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  };
}

export async function resolveSession(token: string | null | undefined) {
  const claims = await readSessionToken(token);
  if (!claims || claims.kind === "legacy") return claims;
  const account = await getPrisma().accessUser.findFirst({
    where: {
      id: claims.id,
      sessionVersion: claims.version,
      admin: claims.admin,
      activatedAt: { not: null },
      ...activeAt(new Date()),
    },
    select: { id: true, admin: true, modules: true, companyIds: true, brandIds: true },
  });
  return account && { kind: "personal" as const, ...account };
}

export function billingAllowed(session: NonNullable<Awaited<ReturnType<typeof resolveSession>>>) {
  return session.admin || (session.kind === "personal" &&
    session.modules.includes(BILLING_MODULE) &&
    (session.companyIds.length > 0 || session.brandIds.length > 0));
}

const digest = (code: string) => createHash("sha256").update(code).digest("hex");

export async function sendAccessCode(
  email: string,
  send: (email: string, code: string) => Promise<void>,
  purpose: "setup" | "reset" = "setup",
) {
  const now = new Date();
  const code = randomBytes(24).toString("base64url");
  const hash = digest(code);
  const db = getPrisma();
  const claim = await db.accessUser.updateMany({
    where: {
      email,
      passwordHash: purpose === "setup" ? null : { not: null },
      AND: [activeAt(now), {
        OR: [{ challengeSentAt: null }, { challengeSentAt: { lte: new Date(+now - 60_000) } }],
      }],
    },
    data: { challengeHash: hash, challengeSentAt: now, challengeUntil: new Date(+now + 15 * 60_000) },
  });
  if (!claim.count) return false;
  try {
    await send(email, code);
  } catch (error) {
    await db.accessUser.updateMany({
      where: { email, challengeHash: hash },
      data: { challengeHash: null, challengeUntil: null, challengeSentAt: null },
    });
    throw error;
  }
  return true;
}

export async function redeemAccessCode(email: string, code: string) {
  if (!/^[\w-]{32}$/.test(code)) return null;
  const now = new Date();
  const grant = randomBytes(32).toString("base64url");
  const changed = await getPrisma().accessUser.updateMany({
    where: {
      email,
      challengeHash: digest(code),
      challengeUntil: { gt: now },
      ...activeAt(now),
    },
    data: { challengeHash: "grant:" + digest(grant), challengeUntil: new Date(+now + 10 * 60_000) },
  });
  return changed.count === 1 ? grant : null;
}

const accountSelect = { id: true, admin: true, sessionVersion: true } as const;
const clearChallenge = { challengeHash: null, challengeUntil: null, challengeSentAt: null };
const clearAttempts = { passwordAttempts: 0, passwordWindowEnd: null };

export async function completePassword(grant: string, password: string) {
  if (!/^[\w-]{43}$/.test(grant) || !validPassword(password)) return null;
  const db = getPrisma();
  const where = { challengeHash: "grant:" + digest(grant), challengeUntil: { gt: new Date() }, ...activeAt(new Date()) };
  const existing = await db.accessUser.findFirst({ where, select: { id: true, passwordHash: true } });
  if (!existing) return null;
  const passwordHash = await hashPassword(password);
  const now = new Date();
  const [account] = await db.accessUser.updateManyAndReturn({
    where: { ...where, id: existing.id, ...activeAt(now), challengeUntil: { gt: now } },
    data: {
      passwordHash, activatedAt: now, ...clearChallenge, ...clearAttempts,
      ...(existing.passwordHash && { sessionVersion: { increment: 1 } }),
    },
    select: accountSelect,
  });
  return account ?? null;
}

async function passwordAttempt(identity: { id: string } | { email: string }, value: string) {
  if (!value || value.length > 256) return null;
  const db = getPrisma();
  const now = new Date();
  const where = { ...identity, passwordHash: { not: null }, activatedAt: { not: null }, ...activeAt(now) };
  await db.accessUser.updateMany({
    where: { AND: [where, { OR: [{ passwordWindowEnd: null }, { passwordWindowEnd: { lte: now } }] }] },
    data: { passwordWindowEnd: new Date(+now + 15 * 60_000), passwordAttempts: 0 },
  });
  const [account] = await db.accessUser.updateManyAndReturn({
    where: { ...where, passwordAttempts: { lt: 5 }, passwordWindowEnd: { gt: now } },
    data: { passwordAttempts: { increment: 1 } },
    select: { ...accountSelect, passwordHash: true },
  });
  return account?.passwordHash && await verifyPassword(value, account.passwordHash) ? account : null;
}

export async function signInWithPassword(email: string, password: string) {
  const account = await passwordAttempt({ email }, password);
  if (!account) return null;
  const result = await getPrisma().accessUser.updateMany({
    where: { id: account.id, sessionVersion: account.sessionVersion, ...activeAt(new Date()) },
    data: clearAttempts,
  });
  return result.count ? { id: account.id, admin: account.admin, sessionVersion: account.sessionVersion } : null;
}

export async function changePersonalPassword(id: string, current: string, password: string) {
  if (!validPassword(password)) return null;
  const account = await passwordAttempt({ id }, current);
  if (!account) return null;
  const passwordHash = await hashPassword(password);
  const [updated] = await getPrisma().accessUser.updateManyAndReturn({
    where: { id, sessionVersion: account.sessionVersion, ...activeAt(new Date()) },
    data: { passwordHash, sessionVersion: { increment: 1 }, ...clearChallenge, ...clearAttempts },
    select: accountSelect,
  });
  return updated ?? null;
}

export async function emailAccessCode(email: string, code: string, purpose: "setup" | "reset" = "setup") {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.AUTH_EMAIL_FROM?.trim();
  const origin = process.env.AUTH_APP_URL?.trim();
  if (!apiKey || !from || !origin)
    throw new Error("Configurez RESEND_API_KEY, AUTH_EMAIL_FROM et AUTH_APP_URL.");
  const login = new URL(purpose === "reset" ? "/login?flow=reset" : "/login?flow=invitation", origin);
  if (login.protocol !== "https:" && login.hostname !== "localhost")
    throw new Error("AUTH_APP_URL doit utiliser HTTPS.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [email],
      subject: "Votre accès à Zuri",
      text: `Ouvrez ${login.href} et saisissez votre adresse e-mail et ce code :\n\n${code}\n\nCe code est valable 15 minutes et ne peut servir qu’une fois.`,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Envoi de l’e-mail refusé (${response.status}).`);
}
