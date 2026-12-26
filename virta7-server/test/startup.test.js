import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runUntilExit, startServer, TEST_ADMIN_CODE, TEST_JWT_SECRET } from './helpers.js';

const good = { JWT_SECRET: TEST_JWT_SECRET, ADMIN_CODE: TEST_ADMIN_CODE };

for (const [name, settings, mentions] of [
  ['JWT_SECRET missing', { ...good, JWT_SECRET: '' }, ['JWT_SECRET']],
  ['ADMIN_CODE missing', { ...good, ADMIN_CODE: '' }, ['ADMIN_CODE']],
  ['both missing', { JWT_SECRET: '', ADMIN_CODE: '   ' }, ['JWT_SECRET', 'ADMIN_CODE']],
  ['the old public JWT_SECRET', { ...good, JWT_SECRET: 'virta7-dev-secret-change-me' }, ['JWT_SECRET']],
  ['the old public ADMIN_CODE', { ...good, ADMIN_CODE: 'virta7-admin' }, ['ADMIN_CODE']],
]) {
  test(`refuses to start with ${name}`, async () => {
    const { code, log } = await runUntilExit(settings);
    assert.equal(code, 1);
    for (const m of mentions) assert.match(log, new RegExp(`- ${m} `));
    assert.doesNotMatch(log, /listening/);
    assert.ok(!log.includes(TEST_JWT_SECRET) && !log.includes(TEST_ADMIN_CODE), 'secrets are never printed');
  });
}

test('starts when both are set', async () => {
  const s = await startServer();
  await s.stop();
});
