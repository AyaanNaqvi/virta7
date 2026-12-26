import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Made up fresh for each run; never real secrets.
export const TEST_JWT_SECRET = randomBytes(32).toString('hex');
export const TEST_ADMIN_CODE = randomBytes(16).toString('hex');

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function spawnServer(settings) {
  // Blank rather than absent, so a developer's own .env can never leak in and
  // point the tests at a real database or a paid API key.
  const blank = Object.fromEntries(
    ['DATABASE_URL', 'ANTHROPIC_API_KEY', 'FIREBASE_SERVICE_ACCOUNT_JSON', 'JWT_SECRET', 'ADMIN_CODE',
      'GOOGLE_CLIENT_ID', 'CONTACT_EMAIL', 'DEVELOPER_NAME', 'CHAT_DAILY_LIMIT', 'TRUST_PROXY_HOPS', 'RENDER'].map((k) => [k, ''])
  );
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: SERVER_DIR,
    env: { ...process.env, ...blank, ...settings },
  });
  const state = { child, log: '' };
  child.stdout.on('data', (d) => (state.log += d));
  child.stderr.on('data', (d) => (state.log += d));
  state.exited = new Promise((resolve) => child.once('exit', resolve));
  return state;
}

function tempDataDir(data) {
  const dir = mkdtempSync(path.join(tmpdir(), 'virta7-test-'));
  if (data) writeFileSync(path.join(dir, 'db.json'), JSON.stringify(data));
  return dir;
}

// For settings that should make the server refuse to start.
export async function runUntilExit(settings) {
  const dataDir = tempDataDir();
  const server = spawnServer({ DATA_DIR: dataDir, PORT: String(await freePort()), ...settings });
  const timer = setTimeout(() => server.child.kill(), 10000);
  const code = await server.exited;
  clearTimeout(timer);
  rmSync(dataDir, { recursive: true, force: true });
  return { code, log: server.log };
}

export async function startServer({ data, settings } = {}) {
  const dataDir = tempDataDir(data);
  const port = await freePort();
  const server = spawnServer({
    DATA_DIR: dataDir,
    PORT: String(port),
    JWT_SECRET: TEST_JWT_SECRET,
    ADMIN_CODE: TEST_ADMIN_CODE,
    // Lets a test pretend to be on different internet addresses.
    TRUST_PROXY_HOPS: '1',
    ...settings,
  });

  async function call(method, url, { token, body, ip = '203.0.113.1' } = {}) {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': ip,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // not JSON (for example an empty 204 reply)
    }
    return { status: res.status, json, headers: res.headers };
  }

  async function stop() {
    server.child.kill();
    await server.exited;
    rmSync(dataDir, { recursive: true, force: true });
  }

  for (let i = 0; ; i++) {
    try {
      await call('GET', '/api/videos');
      break;
    } catch (err) {
      if (i >= 100 || server.child.exitCode !== null) {
        await stop();
        throw new Error(`server did not start: ${err.message}\n${server.log}`);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  return {
    call,
    stop,
    log: () => server.log,
    saved: () => JSON.parse(readFileSync(path.join(dataDir, 'db.json'), 'utf8')),
    register: (role, email, extra = {}, opts = {}) =>
      call('POST', '/api/auth/register', { ...opts, body: { role, name: 'Test', email, password: 'test-pass-1', ...extra } }),
    login: (email, password, opts = {}) => call('POST', '/api/auth/login', { ...opts, body: { email, password } }),
    childLogin: (loginCode, pin, opts = {}) => call('POST', '/api/auth/child-login', { ...opts, body: { loginCode, pin } }),
  };
}
