import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startServer, TEST_ADMIN_CODE, TEST_JWT_SECRET } from './helpers.js';

process.env.JWT_SECRET = TEST_JWT_SECRET;
process.env.ADMIN_CODE = TEST_ADMIN_CODE;
const { createLimiter } = await import('../src/limits.js');

let s;
let tutor;
before(async () => {
  s = await startServer();
  tutor = (await s.register('tutor', 'tutor@example.test')).json;
});
after(() => s.stop());

async function newChild(pin) {
  return (await s.call('POST', '/api/children', { token: tutor.token, body: { name: 'Kid', pin, consent: true } })).json.child;
}
async function repeat(times, fn) {
  const statuses = [];
  for (let i = 0; i < times; i++) statuses.push((await fn(i)).status);
  return statuses;
}

test('a limit ends when its time window is over', () => {
  let t = 0;
  const l = createLimiter({ name: 'x', max: 2, windowMs: 1000, now: () => t });
  l.hit('a');
  assert.equal(l.blockedFor('a'), 0);
  l.hit('a');
  assert.equal(l.blockedFor('a'), 1000);
  assert.equal(l.blockedFor('b'), 0);
  t = 1001;
  assert.equal(l.blockedFor('a'), 0);
});

test('wrong PINs lead to a wait, even for the right PIN', async () => {
  const kid = await newChild('1234');
  const statuses = await repeat(8, (i) => s.childLogin(kid.loginCode, `9${100 + i}`, { ip: '198.51.100.1' }));
  assert.deepEqual(statuses, Array(8).fill(401));
  const blocked = await s.childLogin(kid.loginCode, '1234', { ip: '198.51.100.1' });
  assert.equal(blocked.status, 429);
  assert.match(blocked.json.error, /Please wait \d+ minutes?/);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  // Someone else, and the same child at home, are not affected.
  const other = await newChild('4321');
  assert.equal((await s.childLogin(other.loginCode, '4321', { ip: '198.51.100.1' })).status, 200);
  assert.equal((await s.childLogin(kid.loginCode, '1234', { ip: '198.51.100.2' })).status, 200);
});

test('switching internet address does not get around the PIN limit', async () => {
  const kid = await newChild('1234');
  const statuses = await repeat(25, (i) => s.childLogin(kid.loginCode, `9${100 + i}`, { ip: `192.0.2.${i + 1}` }));
  assert.equal(statuses.filter((x) => x === 401).length, 20);
  assert.equal(statuses.at(-1), 429);
});

test('a few mistakes followed by the right PIN never locks a child out', async () => {
  const kid = await newChild('1234');
  for (let round = 0; round < 3; round++) {
    await repeat(5, () => s.childLogin(kid.loginCode, '0000', { ip: '198.51.100.3' }));
    assert.equal((await s.childLogin(kid.loginCode, '1234', { ip: '198.51.100.3' })).status, 200);
  }
});

test('wrong passwords lead to a wait, whatever the letter case of the email', async () => {
  await s.register('tutor', 'guess@example.test');
  const statuses = await repeat(9, (i) =>
    s.login(i % 2 ? 'guess@example.test' : 'GUESS@example.test', 'wrong', { ip: '198.51.100.4' })
  );
  assert.deepEqual(statuses, [...Array(8).fill(401), 429]);
});

test('unknown accounts look the same as wrong passwords', async () => {
  const a = await s.login('nobody@example.test', 'wrong', { ip: '198.51.100.5' });
  const b = await s.login('tutor@example.test', 'wrong', { ip: '198.51.100.5' });
  assert.deepEqual([a.status, a.json], [b.status, b.json]);
});

test('admin codes cannot be guessed repeatedly at sign-up or login', async () => {
  const ip = '198.51.100.6';
  const statuses = await repeat(5, (i) => s.register('admin', `x${i}@example.test`, { adminCode: `guess${i}` }, { ip }));
  assert.deepEqual(statuses, Array(5).fill(403));
  assert.equal((await s.register('admin', 'x@example.test', { adminCode: TEST_ADMIN_CODE }, { ip })).status, 429);
  const viaLogin = await s.call('POST', '/api/auth/login', {
    ip,
    body: { email: 'tutor@example.test', password: 'test-pass-1', adminCode: 'guess' },
  });
  assert.equal(viaLogin.status, 429);
  const real = await s.register('admin', 'real@example.test', { adminCode: TEST_ADMIN_CODE }, { ip: '198.51.100.7' });
  assert.equal(real.status, 201);
});

test('account deletion cannot be used to guess a PIN', async () => {
  const kid = await newChild('1234');
  const { token } = (await s.childLogin(kid.loginCode, '1234', { ip: '198.51.100.8' })).json;
  const statuses = await repeat(6, () => s.call('DELETE', '/api/auth/me', { token, body: { pin: '0000' } }));
  assert.deepEqual(statuses, [...Array(5).fill(401), 429]);
});

test('odd input is rejected without crashing', async () => {
  for (const bad of [null, 5, {}, [], true]) {
    assert.equal((await s.childLogin(bad, bad, { ip: '198.51.100.9' })).status < 500, true);
    assert.equal((await s.login(bad, bad, { ip: '198.51.100.10' })).status < 500, true);
  }
  assert.equal((await s.register('tutor', { a: 1 }, {}, { ip: '198.51.100.9' })).status, 400);
});

test('chat has a daily limit for everyone together', async () => {
  // The limits sit behind the "is chat set up" check, so use a fake key. An
  // unreachable address guarantees nothing is ever sent to the real service.
  const c = await startServer({
    settings: { ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', CHAT_DAILY_LIMIT: '2' },
  });
  try {
    const adult = (await c.register('tutor', 'chat@example.test')).json.token;
    const newKid = async () => {
      const body = { name: 'Kid', pin: '1234', consent: true, allowChat: true };
      const { child } = (await c.call('POST', '/api/children', { token: adult, body })).json;
      return (await c.childLogin(child.loginCode, '1234')).json.token;
    };
    const [one, two, three] = [await newKid(), await newKid(), await newKid()];
    const chat = (token, message = 'hi') => c.call('POST', '/api/chat', { token, body: { message } });
    assert.equal((await chat(one, 'x'.repeat(2001))).status, 400);
    const first = await Promise.all([chat(one), chat(two)]);
    assert.deepEqual(first.map((r) => r.status), [502, 502]);
    assert.equal((await chat(three)).status, 429);
  } finally {
    await c.stop();
  }
});
