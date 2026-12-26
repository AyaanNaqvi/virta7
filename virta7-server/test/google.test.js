import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { after, before, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { startServer, TEST_ADMIN_CODE } from './helpers.js';

const CLIENT_ID = 'virta7-test.apps.googleusercontent.com';
const newKeys = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
const google = newKeys();
const attacker = newKeys();

function idToken(claims = {}, { key = google.privateKey, ...options } = {}) {
  return jwt.sign(
    { iss: 'https://accounts.google.com', aud: CLIENT_ID, email_verified: true, name: 'Pat', ...claims },
    key,
    { algorithm: 'RS256', keyid: 'test-key', expiresIn: '1h', ...options }
  );
}

let s;
before(async () => {
  s = await startServer({
    settings: {
      GOOGLE_CLIENT_ID: CLIENT_ID,
      TEST_GOOGLE_PUBLIC_KEY: google.publicKey,
      NODE_OPTIONS: `--import=${new URL('./fake-google-keys.mjs', import.meta.url).href}`,
    },
  });
});
after(() => s.stop());

let nextIp = 1;
const signIn = (token, body = {}, path = '/api/auth/google') =>
  s.call('POST', path, { ip: `192.0.2.${nextIp++}`, body: { idToken: token, acceptedPolicy: true, ...body } });
const link = (token, password) => signIn(token, { password }, '/api/auth/google/link');
const accountsFor = (email) => s.saved().users.filter((u) => u.email?.toLowerCase() === email.toLowerCase());

test('a new person gets one tutor account and gets the same one next time', async () => {
  const token = idToken({ sub: 'g-new', email: 'New@example.test' });
  const [first, second] = await Promise.all([signIn(token), signIn(token)]);
  assert.deepEqual([first.status, second.status].sort(), [200, 201]);
  assert.equal(first.json.user.role, 'tutor');
  assert.equal(first.json.user.id, second.json.user.id);
  assert.ok(!('googleSub' in first.json.user));
  assert.equal(accountsFor('new@example.test').length, 1);
  assert.equal((await s.call('GET', '/api/children', { token: first.json.token })).status, 200);
  // Still the same account if the person changes their Google email.
  const renamed = await signIn(idToken({ sub: 'g-new', email: 'renamed@example.test' }));
  assert.equal(renamed.json.user.id, first.json.user.id);
});

test('a new person must agree to the privacy policy before an account is made', async () => {
  const token = idToken({ sub: 'g-agree', email: 'agree@example.test' });
  for (const acceptedPolicy of [undefined, false, 'true', 1]) {
    const r = await signIn(token, { acceptedPolicy });
    assert.equal(r.status, 409);
    assert.equal(r.json.code, 'google_agree_required');
    assert.ok(!r.json.token);
  }
  assert.equal(accountsFor('agree@example.test').length, 0);
  assert.equal((await signIn(token, { acceptedPolicy: true })).status, 201);
  // Someone who already joined is not asked again.
  assert.equal((await signIn(token, { acceptedPolicy: undefined })).status, 200);
});

test('the app is told whether an adult has a password', async () => {
  const viaGoogle = await signIn(idToken({ sub: 'g-flag', email: 'flag@example.test' }));
  assert.equal(viaGoogle.json.user.hasPassword, false);
  assert.equal((await s.register('tutor', 'flag2@example.test')).json.user.hasPassword, true);
});

test('a Google-only account cannot be opened or re-registered with a password', async () => {
  await signIn(idToken({ sub: 'g-only', email: 'only@example.test' }));
  for (const password of ['', 'undefined', 'test-pass-1', null]) {
    assert.equal((await s.login('only@example.test', password)).status, 401);
  }
  assert.equal((await s.register('tutor', 'only@example.test')).status, 409);
});

test('untrustworthy Google tokens are refused', async () => {
  const who = { sub: 'g-bad', email: 'bad@example.test' };
  for (const [why, token] of [
    ['signed by someone else', idToken(who, { key: attacker.privateKey })],
    ['made for another app', idToken({ ...who, aud: 'other.apps.googleusercontent.com' })],
    ['wrong issuer', idToken({ ...who, iss: 'https://evil.example' })],
    ['expired', idToken(who, { expiresIn: '-2h' })],
    ['email not verified', idToken({ ...who, email_verified: false })],
    ['no email', idToken({ sub: 'g-bad' })],
    ['unsigned', jwt.sign({ ...who, aud: CLIENT_ID }, '', { algorithm: 'none' })],
    ['nonsense', 'abc'],
    ['missing', undefined],
    ['not text', { a: 1 }],
  ]) {
    assert.equal((await signIn(token)).status, 401, why);
  }
  assert.equal(accountsFor('bad@example.test').length, 0);
});

test('an existing tutor connects Google only with their password', async () => {
  const existing = (await s.register('tutor', 'tutor@example.test')).json.user;
  const token = idToken({ sub: 'g-tutor', email: 'TUTOR@example.test' });
  const ask = await signIn(token);
  assert.equal(ask.status, 409);
  assert.equal(ask.json.code, 'google_link_required');
  assert.ok(!ask.json.token);
  assert.equal((await link(token, 'wrong')).status, 401);
  assert.equal((await link(token)).status, 401);
  assert.equal((await signIn(token)).status, 409, 'still not connected');

  const connected = await link(token, 'test-pass-1');
  assert.equal(connected.status, 200);
  assert.equal(connected.json.user.id, existing.id);
  assert.equal((await signIn(token)).json.user.id, existing.id);
  assert.equal((await s.login('tutor@example.test', 'test-pass-1')).status, 200, 'password still works');
  assert.equal(accountsFor('tutor@example.test').length, 1);

  // A different Google account that later has the same email can't take over.
  const other = idToken({ sub: 'g-someone-else', email: 'tutor@example.test' });
  assert.equal((await signIn(other)).json.code, 'google_mismatch');
  assert.equal((await link(other, 'test-pass-1')).status, 409);
});

test('connecting Google does not allow extra password guesses', async () => {
  await s.register('tutor', 'guess@example.test');
  const token = idToken({ sub: 'g-guess', email: 'guess@example.test' });
  const statuses = [];
  for (let i = 0; i < 21; i++) statuses.push((await link(token, `wrong${i}`)).status);
  assert.equal(statuses.filter((x) => x === 401).length, 20);
  assert.equal(statuses.at(-1), 429);
});

test('Google never gives admin access', async () => {
  await s.register('admin', 'admin@example.test', { adminCode: TEST_ADMIN_CODE });
  const token = idToken({ sub: 'g-admin', email: 'admin@example.test' });
  assert.equal((await signIn(token)).status, 403);
  assert.equal((await link(token, 'test-pass-1')).status, 403);
  const sneaky = await signIn(idToken({ sub: 'g-sneaky', email: 'sneaky@example.test', role: 'admin' }), {
    role: 'admin',
    adminCode: TEST_ADMIN_CODE,
  });
  assert.equal(sneaky.json.user.role, 'tutor');
});

test('a Google-only tutor can delete their account by confirming with Google', async () => {
  const mine = idToken({ sub: 'g-del', email: 'del@example.test' });
  const { token } = (await signIn(mine)).json;
  const del = (body) => s.call('DELETE', '/api/auth/me', { token, body });
  assert.equal((await del({ password: '' })).status, 401);
  const wrong = await del({ idToken: idToken({ sub: 'g-x', email: 'x@example.test' }) });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.json.error, 'That is a different Google account.');
  assert.equal((await del({ idToken: mine })).status, 204);
  assert.equal(accountsFor('del@example.test').length, 0);
});

test('without a client ID the server still runs and says Google is not set up', async () => {
  const plain = await startServer();
  try {
    const r = await plain.call('POST', '/api/auth/google', { body: { idToken: idToken({ sub: 'x', email: 'x@x.test' }) } });
    assert.equal(r.status, 503);
    assert.equal((await plain.register('tutor', 't@example.test')).status, 201);
  } finally {
    await plain.stop();
  }
});
