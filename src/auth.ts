// Простая авторизация панели: пароль в env, HMAC-подписанная cookie-сессия (раздел 15 ТЗ).

import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";

const COOKIE = "ci_session";
const TTL_MS = 12 * 3600_000;

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function sign(payload: string, secret: string): Promise<string> {
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function authSecret(c: Context): string {
  return c.env.AUTH_SECRET || "dev-secret-change-me";
}

export async function createSession(c: Context): Promise<void> {
  const exp = Date.now() + TTL_MS;
  const payload = `admin.${exp}`;
  const sig = await sign(payload, authSecret(c));
  setCookie(c, COOKIE, `${payload}.${sig}`, {
    httpOnly: true,
    sameSite: "Lax",
    secure: true,
    path: "/",
    maxAge: TTL_MS / 1000,
  });
}

export async function destroySession(c: Context): Promise<void> {
  deleteCookie(c, COOKIE, { path: "/" });
}

export async function sessionValid(c: Context): Promise<boolean> {
  const raw = getCookie(c, COOKIE);
  if (!raw) return false;
  const parts = raw.split(".");
  if (parts.length !== 3) return false;
  const [who, expStr, sig] = parts as [string, string, string];
  const payload = `${who}.${expStr}`;
  const expected = await sign(payload, authSecret(c));
  if (sig !== expected) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  return who === "admin";
}

/** Защита включена, только если задан ADMIN_PASSWORD. */
export function authEnabled(c: Context): boolean {
  return Boolean(c.env.ADMIN_PASSWORD);
}

export async function requireAuth(c: Context, next: () => Promise<Response>): Promise<Response> {
  if (!authEnabled(c)) {
    // Панель открыта: только для локальной разработки — предупреждение в layout.
    c.set("authWarning", true as never);
    await next();
    return c.res;
  }
  if (await sessionValid(c)) {
    await next();
    return c.res;
  }
  return c.redirect("/login");
}
