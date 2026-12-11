import { createHash, randomBytes, randomInt, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import { createCanvas } from '@napi-rs/canvas';

const scrypt = promisify(scryptCallback);
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export const hashToken = token => createHash('sha256').update(String(token)).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = await scrypt(String(password), salt, 64);
  return `scrypt:${salt}:${Buffer.from(derived).toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [, salt, expectedHex] = String(stored || '').split(':');
  if (!salt || !expectedHex) return false;
  const actual = Buffer.from(await scrypt(String(password), salt, 64));
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function randomToken() {
  return randomBytes(32).toString('base64url');
}

const CAPTCHA_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function randomCaptchaCode(length = 5) {
  return Array.from({ length }, () => CAPTCHA_ALPHABET[randomInt(CAPTCHA_ALPHABET.length)]).join('');
}

const CAPTCHA_FONTS = ['DejaVu Sans', 'Nimbus Sans', 'DejaVu Serif', 'Nimbus Roman', 'URW Bookman'];
const captchaShade = (min, max) => {
  const value = randomInt(min, max);
  return `rgb(${value},${value},${value + randomInt(0, 24)})`;
};

// The code is rasterised: a CAPTCHA whose characters sit in the markup as
// text can be read by any script, so only pixels leave the server.
function captchaImage(code) {
  const width = 144;
  const height = 48;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f5f5f7';
  ctx.fillRect(0, 0, width, height);
  for (let index = 0; index < 60; index++) {
    ctx.fillStyle = captchaShade(150, 205);
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.arc(randomInt(width), randomInt(height), randomInt(1, 3), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.textBaseline = 'middle';
  [...code].forEach((character, index) => {
    ctx.save();
    ctx.translate(18 + index * 26 + randomInt(-2, 3), height / 2 + randomInt(-3, 4));
    ctx.rotate(randomInt(-22, 23) * Math.PI / 180);
    ctx.transform(1, 0, randomInt(-20, 21) / 100, 1, 0, 0);
    ctx.font = `bold ${randomInt(22, 27)}px "${CAPTCHA_FONTS[randomInt(CAPTCHA_FONTS.length)]}"`;
    ctx.fillStyle = captchaShade(25, 85);
    ctx.textAlign = 'center';
    ctx.fillText(character, 0, 0);
    ctx.restore();
  });
  // Curves in the text colour run through the glyphs so they cannot simply
  // be thresholded away.
  for (let index = 0; index < 2; index++) {
    ctx.strokeStyle = captchaShade(60, 120);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, randomInt(8, height - 8));
    ctx.bezierCurveTo(randomInt(20, 60), randomInt(10, height - 10), randomInt(80, 120), randomInt(10, height - 10), width, randomInt(12, height - 12));
    ctx.stroke();
  }
  for (let index = 0; index < 4; index++) {
    ctx.strokeStyle = captchaShade(160, 205);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(randomInt(width), randomInt(height));
    ctx.lineTo(randomInt(width), randomInt(height));
    ctx.stroke();
  }
  return `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}`;
}

/** Creates short-lived, IP-bound CAPTCHA challenges for unauthenticated flows. */
export function createCaptchaStore({ ttlMs = 5 * 60_000, maxEntries = 10_000, maxAttempts = 5, generateCode = randomCaptchaCode } = {}) {
  const challenges = new Map();

  const sweep = timestamp => {
    if (challenges.size < maxEntries) return;
    for (const [id, challenge] of challenges) {
      if (challenge.expiresAt <= timestamp) challenges.delete(id);
    }
  };

  return {
    issue(ip, timestamp = Date.now()) {
      sweep(timestamp);
      if (challenges.size >= maxEntries) challenges.delete(challenges.keys().next().value);
      const id = randomToken();
      const code = generateCode();
      const expiresAt = timestamp + ttlMs;
      challenges.set(id, { code, ip: String(ip || 'unknown'), expiresAt, attempts: 0 });
      return { challengeId: id, image: captchaImage(code), expiresAt: new Date(expiresAt).toISOString() };
    },
    verify(challengeId, answer, ip, timestamp = Date.now()) {
      const id = String(challengeId || '');
      const challenge = challenges.get(id);
      if (!challenge || challenge.expiresAt <= timestamp || challenge.ip !== String(ip || 'unknown')) {
        if (challenge?.expiresAt <= timestamp) challenges.delete(id);
        return { ok: false, reason: 'expired' };
      }
      const actual = Buffer.from(String(answer || '').trim().toUpperCase());
      const expected = Buffer.from(challenge.code);
      challenge.attempts += 1;
      const ok = actual.length === expected.length && timingSafeEqual(actual, expected);
      if (ok || challenge.attempts >= maxAttempts) challenges.delete(id);
      return { ok, reason: ok ? 'ok' : 'invalid' };
    },
  };
}

/** Normalizes mainland China mobile numbers accepted by the configured SMS product. */
export function normalizePhoneNumber(value) {
  let phone = String(value || '').trim().replace(/[\s-]/g, '');
  if (phone.startsWith('+86')) phone = phone.slice(3);
  else if (phone.startsWith('86') && phone.length === 13) phone = phone.slice(2);
  return /^1[3-9]\d{9}$/.test(phone) ? phone : '';
}

/** Prevents a single client/number pair from repeatedly requesting SMS messages. */
/**
 * Limits SMS sends independently per number, per client and site-wide, so
 * rotating IPs or numbers cannot be used to flood phones or run up the bill.
 */
export function createSmsSendLimiter({
  intervalMs = 60_000,
  phoneDailyLimit = 10,
  ipHourlyLimit = 20,
  globalHourlyLimit = 600,
  maxEntries = 50_000,
} = {}) {
  const HOUR = 60 * 60_000;
  const DAY = 24 * HOUR;
  const phones = new Map();
  const ips = new Map();
  const global = [];
  const recent = (list, windowMs, timestamp) => {
    while (list.length && timestamp - list[0] >= windowMs) list.shift();
    return list;
  };
  const listFor = (map, key, windowMs, timestamp) => {
    let list = map.get(key);
    if (list) recent(list, windowMs, timestamp);
    if (list && !list.length) { map.delete(key); list = undefined; }
    return list || [];
  };
  const sweep = (map, windowMs, timestamp) => {
    if (map.size < maxEntries) return;
    for (const [key, list] of map) if (!recent(list, windowMs, timestamp).length) map.delete(key);
  };
  const waitFor = (list, limit, windowMs, timestamp) => (list.length >= limit ? windowMs - (timestamp - list[list.length - limit]) : 0);
  return {
    /** Returns { remainingMs, reason } where reason is cooldown | phone | ip | global. */
    check(req, phone, timestamp = Date.now()) {
      const phoneList = listFor(phones, String(phone), DAY, timestamp);
      const last = phoneList.at(-1);
      if (last !== undefined && timestamp - last < intervalMs) return { remainingMs: intervalMs - (timestamp - last), reason: 'cooldown' };
      const phoneWait = waitFor(phoneList, phoneDailyLimit, DAY, timestamp);
      if (phoneWait > 0) return { remainingMs: phoneWait, reason: 'phone' };
      const ipWait = waitFor(listFor(ips, clientIp(req), HOUR, timestamp), ipHourlyLimit, HOUR, timestamp);
      if (ipWait > 0) return { remainingMs: ipWait, reason: 'ip' };
      const globalWait = waitFor(recent(global, HOUR, timestamp), globalHourlyLimit, HOUR, timestamp);
      if (globalWait > 0) return { remainingMs: globalWait, reason: 'global' };
      return { remainingMs: 0, reason: '' };
    },
    remainingMs(req, phone, timestamp = Date.now()) {
      return this.check(req, phone, timestamp).remainingMs;
    },
    record(req, phone, timestamp = Date.now()) {
      sweep(phones, DAY, timestamp);
      sweep(ips, HOUR, timestamp);
      const phoneKey = String(phone);
      const ipKey = clientIp(req);
      if (phones.size >= maxEntries && !phones.has(phoneKey)) return;
      phones.set(phoneKey, [...listFor(phones, phoneKey, DAY, timestamp), timestamp]);
      if (ips.size < maxEntries || ips.has(ipKey)) ips.set(ipKey, [...listFor(ips, ipKey, HOUR, timestamp), timestamp]);
      global.push(timestamp);
    },
  };
}

/**
 * Returns the direct peer unless TRUST_PROXY=loopback and that peer is the
 * local reverse proxy. X-Real-IP is trusted only in that configuration, so a
 * public client cannot spoof its address by sending forwarding headers.
 */
export function clientIp(req, env = process.env) {
  const remote = String(req?.socket?.remoteAddress || 'unknown').trim();
  if (env.TRUST_PROXY !== 'loopback' || !LOOPBACK_ADDRESSES.has(remote)) return remote;
  const forwarded = String(req?.headers?.['x-real-ip'] || '').trim();
  return isIP(forwarded) ? forwarded : remote;
}

export function createLoginAttemptLimiter({ maxAttempts = 8, windowMs = 15 * 60_000, maxEntries = 10_000 } = {}) {
  const attempts = new Map();

  const sweep = timestamp => {
    if (attempts.size < maxEntries) return;
    for (const [key, entry] of attempts) {
      if (timestamp - entry.startedAt >= windowMs) attempts.delete(key);
    }
  };

  const keyFor = (req, username) => `${clientIp(req)}\u0000${String(username || '').trim().toLowerCase()}`;

  return {
    isBlocked(req, username, timestamp = Date.now()) {
      const key = keyFor(req, username);
      const entry = attempts.get(key);
      if (!entry) return false;
      if (timestamp - entry.startedAt >= windowMs) {
        attempts.delete(key);
        return false;
      }
      return entry.count >= maxAttempts;
    },
    recordFailure(req, username, timestamp = Date.now()) {
      sweep(timestamp);
      const key = keyFor(req, username);
      if (!attempts.has(key) && attempts.size >= maxEntries) {
        const oldestKey = attempts.keys().next().value;
        if (oldestKey !== undefined) attempts.delete(oldestKey);
      }
      const previous = attempts.get(key);
      const entry = !previous || timestamp - previous.startedAt >= windowMs
        ? { count: 0, startedAt: timestamp }
        : previous;
      entry.count += 1;
      attempts.set(key, entry);
      return entry.count;
    },
    reset(req, username) {
      attempts.delete(keyFor(req, username));
    },
  };
}
