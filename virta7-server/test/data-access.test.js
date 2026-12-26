import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { startServer, TEST_ADMIN_CODE, TEST_JWT_SECRET } from './helpers.js';

// Data exactly as the previous version saved it, with a readable PIN.
const OLD_DATA = {
  users: [
    {
      id: 'oldkid0001', role: 'child', name: 'Old Kid', avatarId: 'cat', pin: '0420', loginCode: 'ABC234',
      tutorId: null, starsTotal: 7, starsHistory: [], onboarded: true, createdAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  videos: [], routines: [], tasks: [], rewards: [],
  diaryEntries: [
    { id: 'olddiary01', childId: 'oldkid0001', date: '2026-01-01', createdAt: '2026-01-01T00:00:00.000Z', text: 'hello' },
  ],
};

let s;
let a;
let b;
const items = {};
before(async () => {
  s = await startServer({ data: OLD_DATA });
  const family = async (n) => {
    const tutor = (await s.register('tutor', `${n}@example.test`)).json;
    const created = await s.call('POST', '/api/children', { token: tutor.token, body: { name: n, pin: '1234', consent: true } });
    const kid = created.json.child;
    return { tutor, kid, created, kidToken: (await s.childLogin(kid.loginCode, '1234')).json.token };
  };
  a = await family('a');
  b = await family('b');
  const make = async (p, body) => (await s.call('POST', p, { token: a.tutor.token, body: { childId: a.kid.id, ...body } })).json;
  items.routine = (await make('/api/routines', { day: 'monday', time: '08:00', title: 'Brush' })).routine;
  items.task = (await make('/api/tasks', { title: 'Tidy', starReward: 5 })).task;
  items.reward = (await make('/api/rewards', { title: 'Treat', starCost: 2 })).reward;
  items.entry = (await s.call('POST', '/api/diary', { token: a.kidToken, body: { text: 'private' } })).json.entry;
});
after(() => s.stop());

test('existing children keep their PIN, stars and diary after the upgrade', async () => {
  assert.equal((await s.childLogin('ABC234', '0421')).status, 401);
  const login = await s.childLogin('abc234', '0420');
  assert.equal(login.status, 200);
  assert.equal(login.json.user.starsTotal, 7);
  const diary = await s.call('GET', '/api/diary', { token: login.json.token });
  assert.equal(diary.json.entries[0].text, 'hello');
});

test('PINs are never saved readable or sent out', async () => {
  for (const u of s.saved().users.filter((x) => x.role === 'child')) {
    assert.equal(u.pin, undefined);
    assert.match(u.pinHash, /^\$2/);
  }
  const list = await s.call('GET', '/api/children', { token: a.tutor.token });
  const own = await s.call('GET', '/api/auth/me', { token: a.kidToken });
  for (const user of [a.created.json.child, ...list.json.children, own.json.user]) {
    for (const field of ['pin', 'pinHash', 'passwordHash']) assert.ok(!(field in user), `${field} was sent out`);
  }
});

test('another tutor cannot read or change this family', async () => {
  const token = b.tutor.token;
  const { routine, task, reward } = items;
  assert.equal((await s.call('GET', `/api/diary?childId=${a.kid.id}`, { token })).status, 403);
  for (const kind of ['routines', 'tasks', 'rewards']) {
    assert.deepEqual((await s.call('GET', `/api/${kind}?childId=${a.kid.id}`, { token })).json[kind], []);
  }
  const { children } = (await s.call('GET', '/api/children', { token })).json;
  assert.deepEqual(children.map((c) => c.id), [b.kid.id]);
  for (const [method, url, body] of [
    ['POST', '/api/routines', { childId: a.kid.id, day: 'monday', time: '09:00', title: 'x' }],
    ['PATCH', `/api/routines/${routine.id}`, { title: 'x' }],
    ['DELETE', `/api/routines/${routine.id}`],
    ['POST', '/api/routines/reorder', { childId: a.kid.id, day: 'monday', orderedIds: [] }],
    ['POST', '/api/tasks', { childId: a.kid.id, title: 'x' }],
    ['PATCH', `/api/tasks/${task.id}`, { title: 'x' }],
    ['DELETE', `/api/tasks/${task.id}`],
    ['POST', `/api/tasks/${task.id}/approve`],
    ['POST', `/api/tasks/${task.id}/reject`],
    ['POST', '/api/rewards', { childId: a.kid.id, title: 'x' }],
    ['PATCH', `/api/rewards/${reward.id}`, { title: 'x' }],
    ['DELETE', `/api/rewards/${reward.id}`],
  ]) {
    assert.equal((await s.call(method, url, { token, body })).status, 403, `${method} ${url}`);
  }
});

test('another child cannot read or change this child', async () => {
  const token = b.kidToken;
  for (const [kind, key] of [['routines', 'routines'], ['tasks', 'tasks'], ['rewards', 'rewards'], ['diary', 'entries']]) {
    assert.deepEqual((await s.call('GET', `/api/${kind}?childId=${a.kid.id}`, { token })).json[key], []);
  }
  for (const [method, url] of [
    ['POST', `/api/routines/${items.routine.id}/complete`],
    ['POST', `/api/tasks/${items.task.id}/complete`],
    ['POST', `/api/tasks/${items.task.id}/approve`],
    ['POST', `/api/rewards/${items.reward.id}/redeem`],
    ['DELETE', `/api/diary/${items.entry.id}`],
    ['GET', '/api/children'],
  ]) {
    assert.equal((await s.call(method, url, { token })).status, 403, `${method} ${url}`);
  }
});

test('nothing private is available without logging in', async () => {
  for (const url of ['/api/auth/me', '/api/children', '/api/routines', '/api/tasks', '/api/rewards', '/api/diary']) {
    assert.equal((await s.call('GET', url)).status, 401, url);
  }
});

test('faked logins and self-promotion do not work', async () => {
  const id = a.kid.id;
  const get = (token) => s.call('GET', '/api/diary', { token });
  assert.equal((await get(jwt.sign({ sub: id, role: 'child' }, 'virta7-dev-secret-change-me'))).status, 401);
  assert.equal((await get(jwt.sign({ sub: id, role: 'child' }, '', { algorithm: 'none' }))).status, 401);
  // Even a correctly signed token can't claim a role the account doesn't have.
  const inflated = jwt.sign({ sub: b.tutor.user.id, role: 'admin' }, TEST_JWT_SECRET);
  assert.equal((await s.call('POST', '/api/videos', { token: inflated, body: { title: 'x', url: 'x' } })).status, 403);
  await s.call('PATCH', '/api/me', { token: b.tutor.token, body: { role: 'admin', starsTotal: 99 } });
  const me = (await s.call('GET', '/api/auth/me', { token: b.tutor.token })).json.user;
  assert.equal(me.role, 'tutor');
  assert.equal(me.starsTotal, undefined);
});

test('normal use still works from start to finish', async () => {
  const kid = a.kidToken;
  const tutor = a.tutor.token;
  assert.equal((await s.call('POST', `/api/routines/${items.routine.id}/complete`, { token: kid })).json.starsTotal, 1);
  await s.call('POST', `/api/tasks/${items.task.id}/complete`, { token: kid });
  assert.equal((await s.call('POST', `/api/tasks/${items.task.id}/approve`, { token: tutor })).json.task.completed, true);
  assert.equal((await s.call('POST', `/api/rewards/${items.reward.id}/redeem`, { token: kid })).json.starsTotal, 4);
  assert.equal((await s.call('GET', `/api/diary?childId=${a.kid.id}`, { token: tutor })).json.entries.length, 1);

  const admin = (await s.register('admin', 'admin@example.test', { adminCode: TEST_ADMIN_CODE })).json;
  assert.equal((await s.call('GET', '/api/children', { token: admin.token })).json.children.length, 3);
  assert.equal((await s.call('POST', '/api/videos', { token: admin.token, body: { title: 'v', url: 'https://example.test/v.mp4' } })).status, 201);
  assert.equal((await s.login('admin@example.test', 'test-pass-1')).status, 200);

  assert.equal((await s.call('DELETE', '/api/auth/me', { token: kid, body: { pin: '1234' } })).status, 204);
  assert.ok(!s.saved().diaryEntries.some((e) => e.childId === a.kid.id));
});
