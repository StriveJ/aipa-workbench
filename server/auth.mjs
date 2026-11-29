// Temporary access gate until Passkey lands.
//
// The cloud instance is reachable from the public internet. A single long token, delivered through
// the private WeCom channel and exchanged for an HttpOnly cookie, is the minimum bar: no API call
// works without it. Passkey replaces this later; the gate is intentionally simple and removable.
import { createHmac, timingSafeEqual } from 'node:crypto';

export function tokenFromEnv() {
  return process.env.WB_ACCESS_TOKEN || '';
}

export function setupCode() {
  return process.env.WB_SETUP_CODE || '';
}

export function sessionValue(token) {
  return createHmac('sha256', token).update('aipa-workbench-session').digest('hex');
}

export function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return '';
}

export function hasAccess(req, url, token = tokenFromEnv()) {
  if (!token) return true;
  const header = req.headers['x-wb-token'];
  if (typeof header === 'string' && safeEqual(header, token)) return true;
  const cookie = readCookie(req, 'wb_session');
  if (cookie && safeEqual(cookie, sessionValue(token))) return true;
  const query = url.searchParams.get('k');
  return Boolean(query && safeEqual(query, token));
}

export function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function setSessionCookie(res, token) {
  res.setHeader('set-cookie', 'wb_session=' + sessionValue(token) + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000');
}
