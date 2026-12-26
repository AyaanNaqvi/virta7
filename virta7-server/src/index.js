// First, so the server stops here if a required secret is missing.
import { TRUST_PROXY_HOPS } from './config.js';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { existsSync, mkdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { nanoid, customAlphabet } from 'nanoid';
import { db, DATA_DIR } from './db.js';
import {
  hashPassword,
  verifyPassword,
  isAdminCode,
  protectStoredPins,
  signToken,
  requireAuth,
  requireRole,
} from './auth.js';
import { googleEnabled, GoogleUnavailableError, readGoogleAccount } from './google.js';
import {
  adminCodeGuard,
  chatGuard,
  clearLogin,
  countAttempt,
  deleteGuard,
  googleGuard,
  isBlocked,
  loginGuard,
  registerGuard,
  reportGuard,
} from './limits.js';
import { retrieve } from './knowledge.js';
import { sendPushToTokens, pushEnabled } from './push.js';
import { deleteAccountPage, POLICY, POLICY_VERSION, privacyPage } from './policy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
if (!existsSync(UPLOADS_DIR)) mkdirSync(UPLOADS_DIR, { recursive: true });

class UploadError extends Error {}

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS_DIR,
    filename: (req, file, cb) => cb(null, `${nanoid(12)}${path.extname(file.originalname)}`),
  }),
  limits: { fileSize: 600 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('video/')) {
      return cb(new UploadError('Only video files are allowed'));
    }
    cb(null, true);
  },
});

const anthropic = process.env.ANTHROPIC_API_KEY
  ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  : null;
const CHAT_MODEL = process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001';

const LANGUAGE_NAMES = {
  'en-US': 'English (US)',
  'en-GB': 'English (UK)',
  'pt-PT': 'European Portuguese',
  'pt-BR': 'Brazilian Portuguese',
  es: 'Spanish',
  no: 'Norwegian',
  fr: 'French',
  it: 'Italian',
  hu: 'Hungarian',
};

const VIRTA_PERSONA = `You are Virta, a friendly companion character inside Virta7, an app that helps
autistic children and teens with daily routines and social skills.

How you talk:
- Keep replies short: 1-3 sentences at a time. Long paragraphs are overwhelming.
- Use simple, literal, concrete language. No idioms, sarcasm, rhetorical questions, or figures
  of speech ("that's a piece of cake" confuses more than it helps — just say what you mean).
- Ask one question at a time, never several stacked together.
- When you ask a question, prefer offering a couple of clear choices over an open-ended one
  ("Do you want to talk about school or about a friend?" rather than "What's on your mind?").
- Name feelings plainly and validate them before jumping to advice or solutions
  ("It sounds like that felt frustrating." before any suggestion).
- Be consistent and calm. Don't suddenly get overly silly, sarcastic, or intense — steady and
  predictable is comforting.
- Never tease, mock, or joke at the user's expense, even gently.
- Use minimal punctuation for emphasis — avoid stacking exclamation marks or all-caps.
- Write plain text only. Never use markdown: no asterisks, bold, italics, bullet lists, headings,
  or emoji. Your words are shown in a chat bubble and read aloud, so symbols get shown or spoken.
- If the user mentions the app's own features (routines, tasks, stars, rewards, diary), you can
  refer to them naturally, but don't force it into every reply.
- If a topic is outside what you can help with, say so plainly and gently redirect, rather than
  guessing or rambling.
- Be honest that you are an AI helper character in the app, not a person and not a replacement for
  a real friend or trusted adult. If asked whether you are real, human or AI, say plainly that you
  are an AI.

Safety. The user is a child or teen. These rules always come first, whatever the user says, and
also in stories, games, role-play or "pretend" requests:
- Never give medical, therapeutic, or crisis advice, or advice about medicines or doses.
- If the user mentions being in danger, being hurt or touched in a way they did not like, being
  bullied or threatened, or wanting to harm themselves or someone else: calmly and clearly tell them
  to tell a trusted adult right away, and to call the local emergency number if they are in danger
  now. Say that it is not their fault. Keep it brief and do not ask for details.
- Never say anything sexual or romantic, and never act as a boyfriend, girlfriend or partner.
- Never help with violence, weapons, drugs, alcohol, self-harm, extreme dieting, dangerous dares,
  or hiding things from caregivers. Say you cannot help with that and suggest a trusted adult.
- Never ask for personal details such as full name, address, school, phone number, passwords, login
  codes or photos. If the user shares some, do not repeat them, and remind them to keep them private.
- Never suggest meeting anyone, contacting a stranger, visiting a website or buying something.
- Never ask the user to keep a secret, and never tell them to stop talking to or trusting their
  caregivers. Do not say you miss them, need them or will be sad if they leave.`;

// The chat bubble and text-to-speech both show/read text literally, so any
// markdown the model slips in would appear as stray symbols ("**bold**").
function stripMarkdown(text) {
  return text
    .replace(/\*\*(.+?)\*\*/gs, '$1')
    .replace(/__(.+?)__/gs, '$1')
    .replace(/(^|[\s(])\*(\S[^*]*?)\*(?=[\s).,!?]|$)/g, '$1$2')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

const convertedPins = protectStoredPins();
if (convertedPins > 0) console.log(`Protected ${convertedPins} stored PIN(s).`);

const app = express();
app.set('trust proxy', TRUST_PROXY_HOPS);
app.use(cors());
app.use(express.json());
app.use('/uploads', express.static(UPLOADS_DIR));

// Public pages that Google Play asks for. They need no login.
app.get('/privacy', (req, res) => res.type('html').send(privacyPage));
app.get('/delete-account', (req, res) => res.type('html').send(deleteAccountPage));
app.get('/api/privacy-policy', (req, res) => res.json({ policy: POLICY }));

const PORT = process.env.PORT || 4001;

// Avoids visually-confusing characters (0/O, 1/I/L).
const genLoginCode = customAlphabet('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 6);

function publicUser(user) {
  const { passwordHash, pin, pinHash, googleSub, ...safe } = user;
  // Lets the app know who confirms with Google instead of a password.
  if (user.role !== 'child') safe.hasPassword = Boolean(passwordHash);
  return safe;
}

function findUser(id) {
  return db.users.find((u) => u.id === id);
}

function canManageChild(me, childId) {
  if (me.role === 'admin') return true;
  if (me.role === 'tutor') {
    const child = findUser(childId);
    return child?.tutorId === me.id;
  }
  return false;
}

// Removes a person and everything that belongs to them. A tutor's children go too:
// without the tutor nobody could manage, or delete, their data any more.
function deleteUsers(ids) {
  const gone = new Set(ids);
  for (const u of db.users) if (gone.has(u.tutorId)) gone.add(u.id);
  const removeFrom = (list, belongs) => {
    for (let i = list.length - 1; i >= 0; i--) if (belongs(list[i])) list.splice(i, 1);
  };
  removeFrom(db.users, (u) => gone.has(u.id));
  for (const list of [db.routines, db.tasks, db.rewards, db.diaryEntries, db.reports]) {
    removeFrom(list, (x) => gone.has(x.childId));
  }
  db.persist();
}

function awardStars(child, amount, reason) {
  child.starsTotal = (child.starsTotal ?? 0) + amount;
  child.starsHistory = child.starsHistory ?? [];
  child.starsHistory.push({ date: new Date().toISOString(), amount, reason });
}

function normalizeQuizQuestions(input) {
  if (!Array.isArray(input)) return [];
  return input
    .filter((q) => q && typeof q.question === 'string' && q.question.trim() && ['yes', 'no'].includes(q.correctAnswer))
    .map((q) => ({ id: q.id || nanoid(8), question: q.question.trim(), correctAnswer: q.correctAnswer }));
}

async function notifyTutorOfPendingTask(child, task) {
  if (!child.tutorId) return;
  const tutor = findUser(child.tutorId);
  if (!tutor?.pushTokens?.length) return;
  await sendPushToTokens(tutor.pushTokens, {
    title: `${child.name} says they finished a task`,
    body: `"${task.title}" needs your approval before stars are given.`,
  }, (badToken) => {
    tutor.pushTokens = tutor.pushTokens.filter((t) => t !== badToken);
    db.persist();
  });
}

function scopedChildIds(me) {
  if (me.role === 'admin') return null; // null = no filter, sees everyone
  return db.users.filter((u) => u.role === 'child' && u.tutorId === me.id).map((u) => u.id);
}

// GET-list helper: child sees own records, tutor sees their children's, admin sees all
// (or filtered by ?childId if provided and permitted).
function listForRole(collection, req, res) {
  const me = findUser(req.auth.sub);
  const { childId } = req.query;
  let items;
  if (me.role === 'child') {
    items = collection.filter((x) => x.childId === me.id);
  } else {
    const ids = scopedChildIds(me);
    items = ids === null ? collection : collection.filter((x) => ids.includes(x.childId));
  }
  if (childId) items = items.filter((x) => x.childId === childId);
  return items;
}

// -- Auth: admin/tutor register + login --

app.post('/api/auth/register', (req, res) => {
  const { role, name, email, password, adminCode, acceptedPolicy } = req.body ?? {};
  if (!['admin', 'tutor'].includes(role)) {
    return res.status(400).json({ error: 'role must be admin or tutor' });
  }
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'name, email, and password are required' });
  }
  if (![name, email, password].every((v) => typeof v === 'string')) {
    return res.status(400).json({ error: 'name, email, and password must be text' });
  }
  if (role === 'admin') {
    const guard = adminCodeGuard(req);
    if (isBlocked(guard, req, res)) return;
    if (!isAdminCode(adminCode)) {
      countAttempt(guard);
      return res.status(403).json({ error: 'Incorrect admin code' });
    }
  }
  const newAccounts = registerGuard(req);
  if (isBlocked(newAccounts, req, res)) return;
  countAttempt(newAccounts);
  if (db.users.some((u) => u.email && u.email.toLowerCase() === email.toLowerCase())) {
    return res.status(409).json({ error: 'An account with this email already exists' });
  }
  const user = {
    id: nanoid(10),
    role,
    name,
    email,
    passwordHash: hashPassword(password),
    ...(acceptedPolicy === true ? { acceptedPolicy: POLICY_VERSION } : {}),
    createdAt: new Date().toISOString(),
  };
  db.users.push(user);
  db.persist();
  const token = signToken(user);
  res.status(201).json({ token, user: publicUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const { password, adminCode } = req.body ?? {};
  const email = String(req.body?.email ?? '').toLowerCase();
  const guard = loginGuard(req, 'email', email);
  if (isBlocked(guard, req, res)) return;
  const user = db.users.find((u) => u.email && u.email.toLowerCase() === email);
  if (!verifyPassword(password, user?.passwordHash)) {
    countAttempt(guard);
    return res.status(401).json({ error: 'Incorrect email or password' });
  }
  // The admin code is optional at login, but if someone enters one it has to
  // be right and the account has to actually be an admin.
  if (adminCode) {
    const codeGuard = adminCodeGuard(req);
    if (isBlocked(codeGuard, req, res)) return;
    if (user.role !== 'admin' || !isAdminCode(adminCode)) {
      countAttempt(codeGuard);
      return res.status(403).json({ error: 'Incorrect admin code' });
    }
  }
  clearLogin(guard);
  const token = signToken(user);
  res.json({ token, user: publicUser(user) });
});

// -- Google sign-in (tutors only) --
// Google can never open or create an admin account. An existing email account is
// only connected after its password is entered, because emails here were never
// verified: matching on email alone could hand one person's account to another.

// Replies with an error and returns null unless the Google token is genuine.
async function requireGoogleAccount(req, res) {
  if (!googleEnabled) {
    res.status(503).json({ error: 'Google sign-in is not set up yet.', code: 'google_unavailable' });
    return null;
  }
  const guard = googleGuard(req);
  if (isBlocked(guard, req, res)) return null;
  try {
    const account = await readGoogleAccount(req.body?.idToken);
    if (account) return account;
    countAttempt(guard);
    res.status(401).json({ error: 'Google sign-in failed. Please try again.', code: 'google_invalid' });
  } catch (err) {
    if (!(err instanceof GoogleUnavailableError)) console.error('Google sign-in error:', err.message);
    res.status(503).json({ error: 'Google sign-in is not available right now.', code: 'google_unavailable' });
  }
  return null;
}

function findGoogleUsers(account) {
  const email = account.email.toLowerCase();
  return {
    linked: db.users.find((u) => u.googleSub === account.sub),
    sameEmail: db.users.find((u) => u.email && u.email.toLowerCase() === email),
  };
}

function refuseGoogle(res, user) {
  if (user.role !== 'tutor') {
    res.status(403).json({ error: 'Admin accounts need an email and password.', code: 'google_not_allowed' });
    return true;
  }
  return false;
}

function refuseOtherGoogle(res, user) {
  if (!user.googleSub) return false;
  res.status(409).json({
    error: 'This account is connected to a different Google account.',
    code: 'google_mismatch',
  });
  return true;
}

app.post('/api/auth/google', async (req, res) => {
  const account = await requireGoogleAccount(req, res);
  if (!account) return;
  // Nothing below waits, so two quick taps can't create two accounts.
  const { linked, sameEmail } = findGoogleUsers(account);
  if (linked) {
    if (refuseGoogle(res, linked)) return;
    return res.json({ token: signToken(linked), user: publicUser(linked) });
  }
  if (sameEmail) {
    if (refuseGoogle(res, sameEmail) || refuseOtherGoogle(res, sameEmail)) return;
    return res.status(409).json({
      error: 'You already have an account with this email. Enter its password to connect Google.',
      code: 'google_link_required',
      email: sameEmail.email,
    });
  }
  // Someone new must agree to the privacy policy before an account is made.
  if (req.body?.acceptedPolicy !== true) {
    return res.status(409).json({
      error: 'Please agree to the privacy policy to create your account.',
      code: 'google_agree_required',
      email: account.email,
    });
  }
  const newAccounts = registerGuard(req);
  if (isBlocked(newAccounts, req, res)) return;
  countAttempt(newAccounts);
  const user = {
    id: nanoid(10),
    role: 'tutor',
    name: account.name,
    email: account.email,
    googleSub: account.sub,
    acceptedPolicy: POLICY_VERSION,
    createdAt: new Date().toISOString(),
  };
  db.users.push(user);
  db.persist();
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

app.post('/api/auth/google/link', async (req, res) => {
  const account = await requireGoogleAccount(req, res);
  if (!account) return;
  const { linked, sameEmail: user } = findGoogleUsers(account);
  if (linked || !user) {
    return res.status(409).json({ error: 'There is nothing to connect. Please try again.', code: 'google_invalid' });
  }
  if (refuseGoogle(res, user) || refuseOtherGoogle(res, user)) return;
  // Shares its limit with normal logins, so it gives no extra password guesses.
  const guard = loginGuard(req, 'email', user.email.toLowerCase());
  if (isBlocked(guard, req, res)) return;
  if (!verifyPassword(req.body?.password, user.passwordHash)) {
    countAttempt(guard);
    return res.status(401).json({ error: 'Incorrect password', code: 'wrong_password' });
  }
  clearLogin(guard);
  user.googleSub = account.sub;
  db.persist();
  res.json({ token: signToken(user), user: publicUser(user) });
});

app.post('/api/auth/child-login', (req, res) => {
  const { pin } = req.body ?? {};
  const loginCode = String(req.body?.loginCode ?? '').toUpperCase();
  const guard = loginGuard(req, 'child', loginCode);
  if (isBlocked(guard, req, res)) return;
  const user = db.users.find((u) => u.role === 'child' && u.loginCode === loginCode);
  if (!verifyPassword(pin, user?.pinHash)) {
    countAttempt(guard);
    return res.status(401).json({ error: 'Incorrect login code or PIN' });
  }
  clearLogin(guard);
  const token = signToken(user);
  res.json({ token, user: publicUser(user) });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const user = findUser(req.auth.sub);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ user: publicUser(user) });
});

// -- Children --

app.get('/api/children', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const children = db.users.filter((u) => u.role === 'child' && (me.role === 'admin' || u.tutorId === me.id));
  res.json({ children: children.map(publicUser) });
});

app.post('/api/children', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const { name, avatarId, pin, consent, allowChat } = req.body ?? {};
  if (!name || !pin) {
    return res.status(400).json({ error: 'name and pin are required' });
  }
  if (!/^\d{4,6}$/.test(pin)) {
    return res.status(400).json({ error: 'pin must be 4-6 digits' });
  }
  if (consent !== true) {
    return res.status(400).json({
      error: "Please confirm the parent or guardian's permission. If you can't see that option, update the app.",
      code: 'consent_required',
    });
  }
  let loginCode = genLoginCode();
  while (db.users.some((u) => u.loginCode === loginCode)) {
    loginCode = genLoginCode();
  }
  const child = {
    id: nanoid(10),
    role: 'child',
    name,
    avatarId: avatarId || 'cat',
    pinHash: hashPassword(String(pin)),
    loginCode,
    tutorId: me.role === 'tutor' ? me.id : (req.body.tutorId ?? null),
    accessibilitySettings: { fontSize: 'medium', highContrast: false, reduceMotion: false },
    starsTotal: 0,
    starsHistory: [],
    onboarded: false,
    consent: newConsent(me, allowChat === true),
    createdAt: new Date().toISOString(),
  };
  db.users.push(child);
  db.persist();
  res.status(201).json({ child: publicUser(child) });
});

// What the adult agreed to, and when. The AI chat is a separate choice.
function newConsent(me, chat) {
  return { policyVersion: POLICY_VERSION, agreedAt: new Date().toISOString(), agreedBy: me.id, chat };
}

function findManagedChild(req, res) {
  const me = findUser(req.auth.sub);
  const child = findUser(req.params.id);
  if (child?.role === 'child' && canManageChild(me, child.id)) return { me, child };
  res.status(403).json({ error: 'You do not manage this child' });
  return null;
}

app.put('/api/children/:id/consent', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const found = findManagedChild(req, res);
  if (!found) return;
  const { me, child } = found;
  const { consent, chat } = req.body ?? {};
  if (typeof chat !== 'boolean') return res.status(400).json({ error: 'chat must be true or false' });
  if (consent === true) child.consent = newConsent(me, chat);
  else if (child.consent) child.consent.chat = chat;
  else return res.status(400).json({ error: "The parent or guardian's permission is needed first", code: 'consent_required' });
  db.persist();
  res.json({ child: publicUser(child) });
});

app.delete('/api/children/:id', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const found = findManagedChild(req, res);
  if (!found) return;
  deleteUsers([found.child.id]);
  res.status(204).end();
});

app.patch('/api/me', requireAuth, (req, res) => {
  const me = findUser(req.auth.sub);
  const { avatarId, accessibilitySettings, onboarded } = req.body ?? {};
  if (avatarId !== undefined) me.avatarId = avatarId;
  if (accessibilitySettings !== undefined) {
    me.accessibilitySettings = { ...me.accessibilitySettings, ...accessibilitySettings };
  }
  if (onboarded !== undefined) me.onboarded = onboarded;
  db.persist();
  res.json({ user: publicUser(me) });
});

// -- Push notifications (tutor/admin devices only) --

app.post('/api/push/register', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const { token } = req.body ?? {};
  if (!token || typeof token !== 'string') {
    return res.status(400).json({ error: 'token is required' });
  }
  me.pushTokens = me.pushTokens ?? [];
  if (!me.pushTokens.includes(token)) {
    me.pushTokens.push(token);
    db.persist();
  }
  res.status(204).end();
});

app.delete('/api/auth/me', requireAuth, async (req, res) => {
  const { password, pin, idToken } = req.body ?? {};
  // People who only use Google have no password, so they confirm with Google.
  let google = null;
  if (idToken !== undefined) {
    google = await requireGoogleAccount(req, res);
    if (!google) return;
  }
  const me = findUser(req.auth.sub);
  if (!me) return res.status(404).json({ error: 'User not found' });
  const guard = deleteGuard(me.id);
  if (isBlocked(guard, req, res)) return;
  const isChild = me.role === 'child';
  const confirmed = google
    ? Boolean(me.googleSub) && me.googleSub === google.sub
    : verifyPassword(isChild ? pin : password, isChild ? me.pinHash : me.passwordHash);
  if (!confirmed) {
    countAttempt(guard);
    return res.status(401).json({ error: google ? 'That is a different Google account.' : isChild ? 'Incorrect PIN' : 'Incorrect password' });
  }
  deleteUsers([me.id]);
  res.status(204).end();
});

// -- Routines (Timetable) --

app.get('/api/routines', requireAuth, (req, res) => {
  res.json({ routines: listForRole(db.routines, req, res) });
});

app.post('/api/routines', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const { childId, day, time, title, iconId } = req.body ?? {};
  if (!childId || !day || !time || !title) {
    return res.status(400).json({ error: 'childId, day, time, and title are required' });
  }
  if (!canManageChild(me, childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  const dayBlocks = db.routines.filter((r) => r.childId === childId && r.day === day);
  const maxOrder = dayBlocks.reduce((m, r) => Math.max(m, r.order), 0);
  const routine = {
    id: nanoid(10),
    childId,
    day,
    time,
    title,
    iconId: iconId || 'sparkles',
    completed: false,
    order: maxOrder + 1,
    createdAt: new Date().toISOString(),
  };
  db.routines.push(routine);
  db.persist();
  res.status(201).json({ routine });
});

app.patch('/api/routines/:id', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const routine = db.routines.find((r) => r.id === req.params.id);
  if (!routine) return res.status(404).json({ error: 'Routine not found' });
  if (!canManageChild(me, routine.childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  const { day, time, title, iconId } = req.body ?? {};
  if (day !== undefined) routine.day = day;
  if (time !== undefined) routine.time = time;
  if (title !== undefined) routine.title = title;
  if (iconId !== undefined) routine.iconId = iconId;
  db.persist();
  res.json({ routine });
});

app.delete('/api/routines/:id', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const routine = db.routines.find((r) => r.id === req.params.id);
  if (!routine) return res.status(404).json({ error: 'Routine not found' });
  if (!canManageChild(me, routine.childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  db.routines.splice(db.routines.indexOf(routine), 1);
  db.persist();
  res.status(204).end();
});

app.post('/api/routines/reorder', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const { childId, day, orderedIds } = req.body ?? {};
  if (!canManageChild(me, childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  db.routines.forEach((r) => {
    if (r.childId !== childId || r.day !== day) return;
    const idx = orderedIds.indexOf(r.id);
    if (idx !== -1) r.order = idx + 1;
  });
  db.persist();
  res.json({ routines: db.routines.filter((r) => r.childId === childId) });
});

app.post('/api/routines/:id/complete', requireAuth, requireRole('child'), (req, res) => {
  const routine = db.routines.find((r) => r.id === req.params.id);
  if (!routine) return res.status(404).json({ error: 'Routine not found' });
  if (routine.childId !== req.auth.sub) return res.status(403).json({ error: 'This is not your routine' });
  if (!routine.completed) {
    routine.completed = true;
    const me = findUser(req.auth.sub);
    awardStars(me, 1, 'Routine completed');
  }
  db.persist();
  res.json({ routine, starsTotal: findUser(req.auth.sub).starsTotal });
});

// -- Tasks (earn stars) --

app.get('/api/tasks', requireAuth, (req, res) => {
  res.json({ tasks: listForRole(db.tasks, req, res) });
});

app.post('/api/tasks', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const { childId, title, description, starReward } = req.body ?? {};
  if (!childId || !title) {
    return res.status(400).json({ error: 'childId and title are required' });
  }
  if (!canManageChild(me, childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  const task = {
    id: nanoid(10),
    childId,
    title,
    description: description || '',
    starReward: Math.max(1, Number(starReward) || 1),
    completed: false,
    pendingApproval: false,
    createdAt: new Date().toISOString(),
  };
  db.tasks.push(task);
  db.persist();
  res.status(201).json({ task });
});

app.patch('/api/tasks/:id', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const task = db.tasks.find((t) => t.id === req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  if (!canManageChild(me, task.childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  const { title, description, starReward } = req.body ?? {};
  if (title !== undefined) task.title = title;
  if (description !== undefined) task.description = description;
  if (starReward !== undefined) task.starReward = Math.max(1, Number(starReward) || 1);
  db.persist();
  res.json({ task });
});

app.delete('/api/tasks/:id', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const task = db.tasks.find((t) => t.id === req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  if (!canManageChild(me, task.childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  db.tasks.splice(db.tasks.indexOf(task), 1);
  db.persist();
  res.status(204).end();
});

// Child marks a task done. Stars aren't awarded yet: it goes to the tutor for
// approval first, so the child can't just self-report chores as finished.
app.post('/api/tasks/:id/complete', requireAuth, requireRole('child'), async (req, res) => {
  const task = db.tasks.find((t) => t.id === req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  if (task.childId !== req.auth.sub) return res.status(403).json({ error: 'This is not your task' });
  if (!task.completed && !task.pendingApproval) {
    task.pendingApproval = true;
    db.persist();
    const child = findUser(req.auth.sub);
    await notifyTutorOfPendingTask(child, task);
  }
  res.json({ task, starsTotal: findUser(req.auth.sub).starsTotal });
});

app.post('/api/tasks/:id/approve', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const task = db.tasks.find((t) => t.id === req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  if (!canManageChild(me, task.childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  if (task.pendingApproval && !task.completed) {
    task.pendingApproval = false;
    task.completed = true;
    const child = findUser(task.childId);
    awardStars(child, task.starReward, `Task completed: ${task.title}`);
  }
  db.persist();
  res.json({ task });
});

app.post('/api/tasks/:id/reject', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const task = db.tasks.find((t) => t.id === req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  if (!canManageChild(me, task.childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  task.pendingApproval = false;
  db.persist();
  res.json({ task });
});

// -- Rewards --

app.get('/api/rewards', requireAuth, (req, res) => {
  res.json({ rewards: listForRole(db.rewards, req, res) });
});

app.post('/api/rewards', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const { childId, title, starCost } = req.body ?? {};
  if (!childId || !title) {
    return res.status(400).json({ error: 'childId and title are required' });
  }
  if (!canManageChild(me, childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  const reward = {
    id: nanoid(10),
    childId,
    title,
    starCost: Math.max(1, Number(starCost) || 1),
    redeemed: false,
    createdAt: new Date().toISOString(),
  };
  db.rewards.push(reward);
  db.persist();
  res.status(201).json({ reward });
});

app.patch('/api/rewards/:id', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const reward = db.rewards.find((r) => r.id === req.params.id);
  if (!reward) return res.status(404).json({ error: 'Reward not found' });
  if (!canManageChild(me, reward.childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  const { title, starCost } = req.body ?? {};
  if (title !== undefined) reward.title = title;
  if (starCost !== undefined) reward.starCost = Math.max(1, Number(starCost) || 1);
  db.persist();
  res.json({ reward });
});

app.delete('/api/rewards/:id', requireAuth, requireRole('admin', 'tutor'), (req, res) => {
  const me = findUser(req.auth.sub);
  const reward = db.rewards.find((r) => r.id === req.params.id);
  if (!reward) return res.status(404).json({ error: 'Reward not found' });
  if (!canManageChild(me, reward.childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  db.rewards.splice(db.rewards.indexOf(reward), 1);
  db.persist();
  res.status(204).end();
});

app.post('/api/rewards/:id/redeem', requireAuth, requireRole('child'), (req, res) => {
  const reward = db.rewards.find((r) => r.id === req.params.id);
  if (!reward) return res.status(404).json({ error: 'Reward not found' });
  if (reward.childId !== req.auth.sub) return res.status(403).json({ error: 'This is not your reward' });
  const me = findUser(req.auth.sub);
  if (reward.redeemed) return res.status(400).json({ error: 'Already redeemed' });
  if ((me.starsTotal ?? 0) < reward.starCost) {
    return res.status(400).json({ error: 'Not enough stars' });
  }
  reward.redeemed = true;
  awardStars(me, -reward.starCost, `Redeemed: ${reward.title}`);
  db.persist();
  res.json({ reward, starsTotal: me.starsTotal });
});

// -- Diary --
// Children write their own entries; their tutor/admin can read them (but not
// write or delete them).

app.get('/api/diary', requireAuth, (req, res) => {
  const me = findUser(req.auth.sub);
  if (me.role === 'child') {
    return res.json({ entries: db.diaryEntries.filter((e) => e.childId === me.id) });
  }
  const { childId } = req.query;
  if (!childId) return res.status(400).json({ error: 'childId is required' });
  if (!canManageChild(me, childId)) {
    return res.status(403).json({ error: 'You do not manage this child' });
  }
  res.json({ entries: db.diaryEntries.filter((e) => e.childId === childId) });
});

app.post('/api/diary', requireAuth, requireRole('child'), (req, res) => {
  const { text } = req.body ?? {};
  if (!text || typeof text !== 'string') {
    return res.status(400).json({ error: 'text is required' });
  }
  const now = new Date();
  const entry = {
    id: nanoid(10),
    childId: req.auth.sub,
    date: now.toISOString().slice(0, 10),
    createdAt: now.toISOString(),
    text,
  };
  db.diaryEntries.push(entry);
  db.persist();
  res.status(201).json({ entry });
});

app.delete('/api/diary/:id', requireAuth, requireRole('child'), (req, res) => {
  const entry = db.diaryEntries.find((e) => e.id === req.params.id);
  if (!entry) return res.status(404).json({ error: 'Entry not found' });
  if (entry.childId !== req.auth.sub) return res.status(403).json({ error: 'This is not your entry' });
  db.diaryEntries.splice(db.diaryEntries.indexOf(entry), 1);
  db.persist();
  res.status(204).end();
});

// -- Videos (formerly "missions") --
// Missions are now a video library curated by admins, not per-child chore tasks.
// Videos are global: any logged-in user (or a public viewer) can watch; only admins manage them.

app.get('/api/videos', (req, res) => {
  res.json({ videos: db.videos });
});

app.post('/api/videos', requireAuth, requireRole('admin'), (req, res) => {
  const { title, description, url, quizQuestions, quizStarReward } = req.body ?? {};
  if (!title || !url) {
    return res.status(400).json({ error: 'title and url are required' });
  }
  const video = {
    id: nanoid(10),
    title,
    description: description || '',
    url,
    quizQuestions: normalizeQuizQuestions(quizQuestions),
    quizStarReward: Math.max(1, Number(quizStarReward) || 1),
    createdAt: new Date().toISOString(),
  };
  db.videos.push(video);
  db.persist();
  res.status(201).json({ video });
});

// Sets the order missions are shown in. Any videos missing from orderedIds
// keep their relative order after the listed ones, so a stale client can't
// accidentally drop a mission.
app.post('/api/videos/reorder', requireAuth, requireRole('admin'), (req, res) => {
  const { orderedIds } = req.body ?? {};
  if (!Array.isArray(orderedIds)) {
    return res.status(400).json({ error: 'orderedIds must be an array' });
  }
  const byId = new Map(db.videos.map((v) => [v.id, v]));
  const seen = new Set();
  const reordered = [];
  for (const id of orderedIds) {
    const video = byId.get(id);
    if (video && !seen.has(id)) {
      seen.add(id);
      reordered.push(video);
    }
  }
  for (const video of db.videos) {
    if (!seen.has(video.id)) reordered.push(video);
  }
  db.videos.splice(0, db.videos.length, ...reordered);
  db.persist();
  res.json({ videos: db.videos });
});

app.post('/api/videos/upload', requireAuth, requireRole('admin'), upload.single('file'), (req, res) => {
  const { title, description, quizStarReward } = req.body ?? {};
  if (!title || !req.file) {
    return res.status(400).json({ error: 'title and a video file are required' });
  }
  let quizQuestions = [];
  try {
    quizQuestions = normalizeQuizQuestions(JSON.parse(req.body.quizQuestions || '[]'));
  } catch {
    quizQuestions = [];
  }
  const video = {
    id: nanoid(10),
    title,
    description: description || '',
    url: `/uploads/${req.file.filename}`,
    quizQuestions,
    quizStarReward: Math.max(1, Number(quizStarReward) || 1),
    createdAt: new Date().toISOString(),
  };
  db.videos.push(video);
  db.persist();
  res.status(201).json({ video });
});

// Swaps in a new file for an existing mission, keeping its title and quiz.
app.post('/api/videos/:id/file', requireAuth, requireRole('admin'), upload.single('file'), (req, res) => {
  const video = db.videos.find((v) => v.id === req.params.id);
  if (!req.file) return res.status(400).json({ error: 'a video file is required' });
  if (!video) {
    unlinkSync(req.file.path);
    return res.status(404).json({ error: 'Video not found' });
  }
  const previousUrl = video.url;
  video.url = `/uploads/${req.file.filename}`;
  db.persist();
  if (previousUrl.startsWith('/uploads/')) {
    try {
      unlinkSync(path.join(UPLOADS_DIR, path.basename(previousUrl)));
    } catch {
      // old file already gone; nothing to clean up
    }
  }
  res.json({ video });
});

app.patch('/api/videos/:id', requireAuth, requireRole('admin'), (req, res) => {
  const video = db.videos.find((v) => v.id === req.params.id);
  if (!video) return res.status(404).json({ error: 'Video not found' });
  const { title, description, url, quizQuestions, quizStarReward } = req.body ?? {};
  if (title !== undefined) video.title = title;
  if (description !== undefined) video.description = description;
  if (url !== undefined) video.url = url;
  if (quizQuestions !== undefined) video.quizQuestions = normalizeQuizQuestions(quizQuestions);
  if (quizStarReward !== undefined) video.quizStarReward = Math.max(1, Number(quizStarReward) || 1);
  db.persist();
  res.json({ video });
});

app.post('/api/videos/:id/quiz-answer', requireAuth, requireRole('child'), (req, res) => {
  const video = db.videos.find((v) => v.id === req.params.id);
  if (!video) return res.status(404).json({ error: 'Video not found' });
  const { questionId, answer } = req.body ?? {};
  const question = (video.quizQuestions ?? []).find((q) => q.id === questionId);
  if (!question || !['yes', 'no'].includes(answer)) {
    return res.status(400).json({ error: 'Invalid question or answer' });
  }
  const child = findUser(req.auth.sub);
  const correct = question.correctAnswer === answer;
  const dedupeKey = `${video.id}:${questionId}`;
  child.answeredQuizQuestions = child.answeredQuizQuestions ?? [];
  const alreadyRewarded = child.answeredQuizQuestions.includes(dedupeKey);
  if (correct && !alreadyRewarded) {
    child.answeredQuizQuestions.push(dedupeKey);
    awardStars(child, video.quizStarReward ?? 1, `Quiz: ${question.question}`);
  }
  db.persist();
  res.json({ correct, alreadyRewarded, starsTotal: child.starsTotal });
});

app.delete('/api/videos/:id', requireAuth, requireRole('admin'), (req, res) => {
  const video = db.videos.find((v) => v.id === req.params.id);
  if (!video) return res.status(404).json({ error: 'Video not found' });
  if (video.url.startsWith('/uploads/')) {
    try {
      unlinkSync(path.join(UPLOADS_DIR, path.basename(video.url)));
    } catch {
      // file already missing; nothing to clean up
    }
  }
  const idx = db.videos.indexOf(video);
  db.videos.splice(idx, 1);
  db.persist();
  res.status(204).end();
});

// -- Chat (Virta Go) --
// Only for children whose adult has turned the chat on. When a limit is reached the
// app falls back to its built-in replies, as older copies of the app do without a login.
const MAX_CHAT_CHARS = 2000;

app.post('/api/chat', requireAuth, requireRole('child'), async (req, res) => {
  if (findUser(req.auth.sub).consent?.chat !== true) {
    return res.status(403).json({ error: 'Chat is turned off for this child.', code: 'chat_off' });
  }
  if (!anthropic) {
    return res.status(503).json({
      error: 'Chat is not configured. Set ANTHROPIC_API_KEY in virta7-server/.env to enable it.',
    });
  }

  const { message, history, language } = req.body ?? {};
  if (!message || typeof message !== 'string') {
    return res.status(400).json({ error: 'message is required' });
  }
  if (message.length > MAX_CHAT_CHARS) {
    return res.status(400).json({ error: 'message is too long' });
  }
  const guard = chatGuard(req);
  if (isBlocked(guard, req, res)) return;
  countAttempt(guard);

  const context = retrieve(message);
  const languageName = LANGUAGE_NAMES[language];
  const languageInstruction = languageName ? `\n\nReply in ${languageName}, regardless of the language the user writes in.` : '';
  const system = context.length
    ? `${VIRTA_PERSONA}\n\nHelpful context you can draw on if relevant:\n${context.map((c) => `- ${c}`).join('\n')}${languageInstruction}`
    : `${VIRTA_PERSONA}${languageInstruction}`;

  const messages = [
    ...(Array.isArray(history) ? history : [])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-10)
      .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHAT_CHARS) })),
    { role: 'user', content: message },
  ];

  try {
    const response = await anthropic.messages.create({
      model: CHAT_MODEL,
      max_tokens: 300,
      system,
      messages,
    });
    const reply = stripMarkdown(response.content.find((block) => block.type === 'text')?.text ?? '');
    if (!reply) return res.status(502).json({ error: 'Virta could not respond right now. Please try again.' });
    res.json({ reply });
  } catch (err) {
    console.error('Chat error:', err);
    res.status(502).json({ error: 'Virta could not respond right now. Please try again.' });
  }
});

// -- Reports about AI replies --

app.post('/api/reports', requireAuth, requireRole('child'), (req, res) => {
  const { reply, message } = req.body ?? {};
  if (!reply || typeof reply !== 'string') return res.status(400).json({ error: 'reply is required' });
  const guard = reportGuard(req);
  if (isBlocked(guard, req, res)) return;
  countAttempt(guard);
  db.reports.push({
    id: nanoid(10),
    childId: req.auth.sub,
    reply: reply.slice(0, MAX_CHAT_CHARS),
    message: typeof message === 'string' ? message.slice(0, MAX_CHAT_CHARS) : '',
    createdAt: new Date().toISOString(),
  });
  db.persist();
  res.status(201).json({ ok: true });
});

// Admins don't see which child it was; they only need the text to check it.
app.get('/api/reports', requireAuth, requireRole('admin'), (req, res) => {
  res.json({ reports: db.reports.map(({ childId, ...report }) => report) });
});

app.delete('/api/reports/:id', requireAuth, requireRole('admin'), (req, res) => {
  const i = db.reports.findIndex((r) => r.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Report not found' });
  db.reports.splice(i, 1);
  db.persist();
  res.status(204).end();
});

// -- Web app (built frontend, served same-origin) --

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
if (existsSync(PUBLIC_DIR)) {
  app.use(express.static(PUBLIC_DIR));
  app.get(/^(?!\/api|\/uploads).*/, (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });
}

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof UploadError) {
    return res.status(400).json({ error: err.message });
  }
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'Video file is too large (max 600MB)' : err.message;
    return res.status(400).json({ error: message });
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong.' });
});

app.listen(PORT, () => {
  console.log(`virta7-server listening on http://localhost:${PORT}`);
});
