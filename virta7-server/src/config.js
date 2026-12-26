import 'dotenv/config';

// Values that have appeared in this repository. Anyone can read them, so they
// are treated exactly like a missing value.
const PUBLIC_VALUES = ['virta7-dev-secret-change-me', 'virta7-admin', 'change-me'];

function readSecret(name) {
  const value = (process.env[name] ?? '').trim();
  if (!value) return { problem: `${name} is not set.` };
  if (PUBLIC_VALUES.includes(value)) {
    return { problem: `${name} is set to an example value from the public code. Choose a private one.` };
  }
  return { value };
}

const jwtSecret = readSecret('JWT_SECRET');
const adminCode = readSecret('ADMIN_CODE');

const problems = [jwtSecret.problem, adminCode.problem].filter(Boolean);
if (problems.length > 0) {
  console.error(
    `virta7-server cannot start:\n${problems.map((p) => `- ${p}`).join('\n')}\n` +
      'Set these in the Render dashboard (Environment), or in virta7-server/.env when running locally.'
  );
  process.exit(1);
}

export const JWT_SECRET = jwtSecret.value;
export const ADMIN_CODE = adminCode.value;

if (JWT_SECRET.length < 32) console.warn('Warning: JWT_SECRET is short. Use at least 32 random characters.');
if (ADMIN_CODE.length < 16) console.warn('Warning: ADMIN_CODE is short. Use at least 16 random characters.');

// Google sign-in is optional: with no client ID the server runs without it.
// Several can be listed, separated by commas (for example if iPhone is added).
export const GOOGLE_CLIENT_IDS = (process.env.GOOGLE_CLIENT_ID ?? '')
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean);

// Shown in the privacy policy and on the account deletion page. Google Play needs both.
export const CONTACT_EMAIL = (process.env.CONTACT_EMAIL ?? '').trim();
export const DEVELOPER_NAME = (process.env.DEVELOPER_NAME ?? '').trim();
if (!CONTACT_EMAIL || !DEVELOPER_NAME) {
  console.warn('Warning: set CONTACT_EMAIL and DEVELOPER_NAME to complete the privacy policy.');
}

function readNumber(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

// How many proxies sit in front of the server. Needed to tell visitors apart:
// too low and everyone shares one address, too high and addresses can be faked.
export const TRUST_PROXY_HOPS = readNumber('TRUST_PROXY_HOPS', process.env.RENDER ? 3 : 0);

// Most AI chat replies allowed per 24 hours across everyone, to cap the bill.
export const CHAT_DAILY_LIMIT = readNumber('CHAT_DAILY_LIMIT', 2000);
