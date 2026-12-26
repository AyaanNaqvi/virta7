import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { startServer, TEST_ADMIN_CODE } from './helpers.js';

// A pretend AI service on this computer, so nothing is sent to the real one.
const sent = [];
let aiReply = 'Hello from the test.';
const ai = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    sent.push(JSON.parse(body));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      id: 'msg_test', type: 'message', role: 'assistant', model: 'test', stop_reason: 'end_turn',
      content: aiReply ? [{ type: 'text', text: aiReply }] : [], usage: { input_tokens: 1, output_tokens: 1 },
    }));
  });
});

let s;
before(async () => {
  await new Promise((resolve) => ai.listen(0, '127.0.0.1', resolve));
  s = await startServer({
    // A child from before permissions existed.
    data: { users: [{ id: 'oldkid0001', role: 'child', name: 'Old', pin: '0420', loginCode: 'ABC234', tutorId: 'oldtutor01', starsTotal: 3 },
      { id: 'oldtutor01', role: 'tutor', name: 'Old Tutor', email: 'old@example.test', passwordHash: 'x' }] },
    settings: {
      ANTHROPIC_API_KEY: 'test',
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${ai.address().port}`,
      CONTACT_EMAIL: 'help@example.test',
      DEVELOPER_NAME: 'Test <Dev>',
    },
  });
});
after(async () => {
  await s.stop();
  ai.close();
});

async function family(name, extra = {}) {
  const tutor = (await s.register('tutor', `${name}@example.test`)).json;
  const body = { name, pin: '1234', consent: true, allowChat: true, ...extra };
  const { child } = (await s.call('POST', '/api/children', { token: tutor.token, body })).json;
  return { tutor, child, kid: (await s.childLogin(child.loginCode, '1234')).json.token };
}
const chat = (token) => s.call('POST', '/api/chat', { token, body: { message: 'hi' } });

test('a child cannot be added without permission', async () => {
  const { token } = (await s.register('tutor', 'noconsent@example.test')).json;
  for (const consent of [undefined, false, 'true', 1]) {
    const r = await s.call('POST', '/api/children', { token, body: { name: 'x', pin: '1234', consent } });
    assert.equal(r.status, 400);
    assert.equal(r.json.code, 'consent_required');
  }
});

test('AI chat works only for children whose adult turned it on', async () => {
  const f = await family('chatty', { allowChat: undefined });
  const url = `/api/children/${f.child.id}/consent`;
  assert.equal((await chat()).status, 401);
  assert.equal((await chat(f.tutor.token)).status, 403);
  assert.equal((await chat(f.kid)).json.code, 'chat_off');
  assert.equal(sent.length, 0, 'nothing was sent to the AI');

  // A child, or another tutor, cannot turn it on.
  const other = await family('other');
  for (const token of [f.kid, other.tutor.token]) {
    assert.equal((await s.call('PUT', url, { token, body: { consent: true, chat: true } })).status, 403);
  }
  assert.equal((await s.call('PUT', url, { token: f.tutor.token, body: { chat: true } })).status, 200);
  assert.deepEqual((await chat(f.kid)).json, { reply: 'Hello from the test.' });
  assert.match(sent[0].system, /you\s+are an AI/);
  assert.ok(!JSON.stringify(sent[0]).includes('chatty'), "the child's name is not sent");

  await s.call('PUT', url, { token: f.tutor.token, body: { chat: false } });
  assert.equal((await chat(f.kid)).status, 403);
});

test('an empty AI reply is treated as an error, not shown as a blank message', async () => {
  const f = await family('blank');
  aiReply = '';
  assert.equal((await chat(f.kid)).status, 502);
  aiReply = 'Hello from the test.';
});

test('children from before permissions keep working, with chat off', async () => {
  const { token, user } = (await s.childLogin('ABC234', '0420')).json;
  assert.equal(user.starsTotal, 3);
  assert.equal((await s.call('POST', '/api/diary', { token, body: { text: 'hello' } })).status, 201);
  assert.equal((await chat(token)).json.code, 'chat_off');
});

test('chat for an older child needs permission, not just the switch', async () => {
  const admin = (await s.register('admin', 'admin1@example.test', { adminCode: TEST_ADMIN_CODE })).json.token;
  const put = (body) => s.call('PUT', '/api/children/oldkid0001/consent', { token: admin, body });
  assert.equal((await put({ chat: true })).json.code, 'consent_required');
  const saved = (await put({ consent: true, chat: true })).json.child.consent;
  assert.equal(saved.chat, true);
  assert.ok(saved.agreedAt && saved.agreedBy && saved.policyVersion);
});

test('children can report replies; only admins can read them', async () => {
  const f = await family('reporter');
  const admin = (await s.register('admin', 'admin2@example.test', { adminCode: TEST_ADMIN_CODE })).json.token;
  assert.equal((await s.call('POST', '/api/reports', { token: f.kid, body: { reply: 'bad', message: 'hi' } })).status, 201);
  assert.equal((await s.call('POST', '/api/reports', { body: { reply: 'bad' } })).status, 401);
  assert.equal((await s.call('POST', '/api/reports', { token: f.kid, body: {} })).status, 400);
  for (const token of [f.kid, f.tutor.token]) assert.equal((await s.call('GET', '/api/reports', { token })).status, 403);
  const { reports } = (await s.call('GET', '/api/reports', { token: admin })).json;
  const report = reports.find((r) => r.reply === 'bad');
  assert.equal(report.message, 'hi');
  assert.ok(!('childId' in report));
  assert.equal((await s.call('DELETE', `/api/reports/${report.id}`, { token: f.tutor.token })).status, 403);
  assert.equal((await s.call('DELETE', `/api/reports/${report.id}`, { token: admin })).status, 204);
  assert.ok(!s.saved().reports.some((r) => r.id === report.id));
});

async function addRecords(f) {
  const own = { token: f.tutor.token };
  await s.call('POST', '/api/routines', { ...own, body: { childId: f.child.id, day: 'monday', time: '08:00', title: 'x' } });
  await s.call('POST', '/api/tasks', { ...own, body: { childId: f.child.id, title: 'x' } });
  await s.call('POST', '/api/rewards', { ...own, body: { childId: f.child.id, title: 'x', starCost: 1 } });
  await s.call('POST', '/api/diary', { token: f.kid, body: { text: 'x' } });
  await s.call('POST', '/api/reports', { token: f.kid, body: { reply: 'x' } });
}
const recordsOf = (id) => {
  const d = s.saved();
  return [d.routines, d.tasks, d.rewards, d.diaryEntries, d.reports].map((l) => l.filter((x) => x.childId === id).length);
};

test('deleting a tutor also deletes their children, and nobody else', async () => {
  const gone = await family('gone');
  const stays = await family('stays');
  await addRecords(gone);
  await addRecords(stays);
  assert.deepEqual(recordsOf(gone.child.id), [1, 1, 1, 1, 1]);
  const del = (password) => s.call('DELETE', '/api/auth/me', { token: gone.tutor.token, body: { password } });
  assert.equal((await del('wrong')).status, 401);
  assert.equal((await del('test-pass-1')).status, 204);
  assert.deepEqual(recordsOf(gone.child.id), [0, 0, 0, 0, 0]);
  assert.ok(!s.saved().users.some((u) => [gone.child.id, gone.tutor.user.id].includes(u.id)));
  assert.equal((await s.call('GET', '/api/diary', { token: gone.kid })).json.code, 'account_deleted');
  assert.deepEqual(recordsOf(stays.child.id), [1, 1, 1, 1, 1]);
  assert.equal((await s.call('GET', '/api/diary', { token: stays.kid })).status, 200);
});

test('a tutor can delete one of their own children only', async () => {
  const f = await family('onekid');
  const other = await family('notmine');
  await addRecords(f);
  const del = (id, token) => s.call('DELETE', `/api/children/${id}`, { token });
  assert.equal((await del(f.child.id, other.tutor.token)).status, 403);
  assert.equal((await del(f.child.id, f.kid)).status, 403);
  assert.equal((await del(other.tutor.user.id, f.tutor.token)).status, 403, 'only children can be deleted this way');
  assert.equal((await del(f.child.id, f.tutor.token)).status, 204);
  assert.deepEqual(recordsOf(f.child.id), [0, 0, 0, 0, 0]);
  assert.equal((await s.call('GET', '/api/children', { token: f.tutor.token })).status, 200);
});

test('the privacy and deletion pages are public', async () => {
  for (const url of ['/privacy', '/delete-account']) {
    const r = await s.call('GET', url);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
  }
  const { policy } = (await s.call('GET', '/api/privacy-policy')).json;
  assert.match(JSON.stringify(policy), /help@example\.test/);
});
