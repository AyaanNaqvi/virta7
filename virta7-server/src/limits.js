import { createHash } from 'node:crypto';
import { CHAT_DAILY_LIMIT, TRUST_PROXY_HOPS } from './config.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

// Counts events per key in a fixed time window. Kept in memory: the server runs
// as a single instance, and a restart simply clears the counts.
export function createLimiter({ name, max, windowMs, now = Date.now }) {
  const entries = new Map();
  let nextSweep = now() + windowMs;

  function current(key) {
    const t = now();
    if (t >= nextSweep) {
      for (const [k, e] of entries) if (e.resetAt <= t) entries.delete(k);
      nextSweep = t + windowMs;
    }
    const entry = entries.get(key);
    return entry && entry.resetAt > t ? entry : null;
  }

  return {
    name,
    // Milliseconds to wait, or 0 when another attempt is allowed.
    blockedFor(key) {
      const entry = current(key);
      return entry && entry.count >= max ? entry.resetAt - now() : 0;
    },
    hit(key) {
      const entry = current(key);
      if (entry) entry.count += 1;
      else entries.set(key, { count: 1, resetAt: now() + windowMs });
    },
    clear(key) {
      entries.delete(key);
    },
  };
}

const limiter = (name, max, windowMs) => createLimiter({ name, max, windowMs });

// Wrong passwords and PINs. The per-account limit is the important one: it holds
// even if someone switches or fakes internet addresses.
const loginPair = limiter('login (account + address)', 8, 15 * MINUTE);
const loginAccount = limiter('login (account)', 20, HOUR);
const loginAddress = limiter('login (address)', 100, 15 * MINUTE);

const adminCodeAddress = limiter('admin code (address)', 5, 15 * MINUTE);
const adminCodeTotal = limiter('admin code (everyone)', 50, HOUR);

const registerAddress = limiter('new accounts (address)', 20, HOUR);
const googleAddress = limiter('Google sign-in (address)', 60, 15 * MINUTE);
const deleteAccount = limiter('delete account', 5, 15 * MINUTE);

const chatChild = limiter('chat (child)', 60, 10 * MINUTE);
const reportChild = limiter('chat reports (child)', 20, HOUR);
const chatTotal = limiter('chat (everyone, daily)', CHAT_DAILY_LIMIT, 24 * HOUR);

// Fixed-size keys, so long made-up emails can't fill up memory.
const keyFor = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('base64url');

// Each guard below is a list of [limiter, key] pairs that belong together.
export function loginGuard(req, kind, account) {
  return [
    [loginPair, keyFor(kind, account, req.ip)],
    [loginAccount, keyFor(kind, account)],
    [loginAddress, keyFor(req.ip)],
  ];
}
export const adminCodeGuard = (req) => [
  [adminCodeAddress, keyFor(req.ip)],
  [adminCodeTotal, 'all'],
];
export const registerGuard = (req) => [[registerAddress, keyFor(req.ip)]];
export const googleGuard = (req) => [[googleAddress, keyFor(req.ip)]];
export const deleteGuard = (userId) => [[deleteAccount, userId]];
export const chatGuard = (req) => [
  [chatChild, req.auth.sub],
  [chatTotal, 'all'],
];

export const reportGuard = (req) => [[reportChild, req.auth.sub]];

// A correct login clears only that person's own count from that address.
export function clearLogin(guard) {
  const [pair, key] = guard[0];
  pair.clear(key);
}

export function countAttempt(guard) {
  for (const [l, key] of guard) l.hit(key);
}

// Sends the "please wait" reply and returns true if any limit has been reached.
export function isBlocked(guard, req, res) {
  let wait = 0;
  let reached = null;
  for (const [l, key] of guard) {
    const ms = l.blockedFor(key);
    if (ms > wait) {
      wait = ms;
      reached = l;
    }
  }
  if (!reached) return false;

  // No personal details here. "forwarded" should normally equal "trusted"; if it
  // doesn't, TRUST_PROXY_HOPS needs adjusting.
  const forwarded = (req.get('x-forwarded-for') ?? '').split(',').filter((s) => s.trim()).length;
  console.warn(`Limit reached: ${reached.name} (proxies forwarded=${forwarded}, trusted=${TRUST_PROXY_HOPS})`);

  const minutes = Math.ceil(wait / MINUTE);
  res.set('Retry-After', String(Math.ceil(wait / 1000)));
  res.status(429).json({
    error: `Too many tries. Please wait ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} and try again.`,
  });
  return true;
}
