import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createHash, timingSafeEqual } from 'node:crypto';
import { ADMIN_CODE, JWT_SECRET } from './config.js';
import { db } from './db.js';

export function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

// Compared against when an account doesn't exist, so a wrong email or login code
// takes as long to reject as a wrong password and can't be told apart by timing.
const NO_ACCOUNT_HASH = hashPassword('no such account');

// Used for both passwords and child PINs.
export function verifyPassword(password, hash) {
  const matches = bcrypt.compareSync(typeof password === 'string' ? password : '', hash || NO_ACCOUNT_HASH);
  return Boolean(hash) && matches;
}

export function isAdminCode(value) {
  if (typeof value !== 'string') return false;
  const digest = (s) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(value), digest(ADMIN_CODE));
}

// Older data has PINs saved as readable text. Replaces each with a hash; the PIN
// the child types stays the same. Returns how many were converted.
export function protectStoredPins() {
  let converted = 0;
  for (const user of db.users) {
    if (user.pin === undefined) continue;
    user.pinHash = hashPassword(String(user.pin));
    delete user.pin;
    converted += 1;
  }
  if (converted > 0) db.persist();
  return converted;
}

export function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, JWT_SECRET, { expiresIn: '30d' });
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing token' });
  }
  try {
    const payload = jwt.verify(header.slice(7), JWT_SECRET, { algorithms: ['HS256'] });
    const user = db.users.find((u) => u.id === payload.sub);
    if (!user) {
      return res.status(401).json({ error: 'User not found', code: 'account_deleted' });
    }
    // The role comes from the stored account, never from the token.
    req.auth = { ...payload, role: user.role };
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.auth?.role)) {
      return res.status(403).json({ error: 'Not allowed for this role' });
    }
    next();
  };
}
