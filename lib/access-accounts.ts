import { createHash, randomBytes } from "node:crypto";
import { readSessionToken } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";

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
) {
  const now = new Date();
  const code = randomBytes(24).toString("base64url");
  const hash = digest(code);
  const db = getPrisma();
  const claim = await db.accessUser.updateMany({
    where: {
      email,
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
  const [account] = await getPrisma().accessUser.updateManyAndReturn({
    where: {
      email,
      challengeHash: digest(code),
      challengeUntil: { gt: now },
      ...activeAt(now),
    },
    data: { activatedAt: now, challengeHash: null, challengeUntil: null },
    select: { id: true, admin: true, sessionVersion: true },
  });
  return account ?? null;
}

export async function emailAccessCode(email: string, code: string) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.AUTH_EMAIL_FROM?.trim();
  const origin = process.env.AUTH_APP_URL?.trim();
  if (!apiKey || !from || !origin)
    throw new Error("Configurez RESEND_API_KEY, AUTH_EMAIL_FROM et AUTH_APP_URL.");
  const login = new URL("/login", origin);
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
