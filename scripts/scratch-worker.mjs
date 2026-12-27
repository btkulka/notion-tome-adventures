import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'tome-worker-check-'));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

let passed = 0;
function check(condition, what, detail) {
  if (!condition) throw new Error(`${what}${detail === undefined ? '' : `\n      got: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
  passed += 1;
  console.log(`  ok  ${what}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function wrangler(args) {
  const res = spawnSync(`npx wrangler ${args}`, { shell: true, encoding: 'utf8', env: { ...process.env, CI: '1' } });
  if (res.status !== 0) throw new Error(`wrangler ${args.split(' ').slice(0, 3).join(' ')} failed:\n${res.stdout}\n${res.stderr}`);
}

function sql(statement) {
  const file = path.join(scratch, 'statement.sql');
  fs.writeFileSync(file, statement);
  wrangler(`d1 execute tome --local --persist-to "${scratch}" --file "${file}"`);
}

let worker = null;
let base = '';

async function startWorker() {
  const port = await freePort();
  const inspector = await freePort();
  const log = [];
  worker = spawn(`npx wrangler dev --port ${port} --inspector-port ${inspector} --persist-to "${scratch}" --var DEV_LOGIN:1`, {
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CI: '1' },
  });
  worker.stdout.setEncoding('utf8').on('data', (d) => log.push(d));
  worker.stderr.setEncoding('utf8').on('data', (d) => log.push(d));
  base = `http://127.0.0.1:${port}`;
  const until = Date.now() + 90000;
  for (;;) {
    if (worker.exitCode !== null) throw new Error(`wrangler dev stopped:\n${log.join('')}`);
    try {
      if ((await fetch(`${base}/api/me`)).status === 401) return;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > until) throw new Error(`wrangler dev never came up:\n${log.join('')}`);
    await sleep(500);
  }
}

function stopWorker() {
  if (!worker || worker.exitCode !== null) return;
  // kill() would only stop the shell on Windows, leaving wrangler and workerd behind.
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(worker.pid), '/T', '/F'], { stdio: 'ignore' });
  else worker.kill();
  worker = null;
}

/** Someone signed in: their cookie, and calls made as them. */
async function signIn(userId) {
  const res = await fetch(`${base}/auth/dev`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId }) });
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
  if (!res.ok || !cookie) throw new Error(`dev sign-in as ${userId} failed: ${res.status} ${await res.text()}`);
  const call = async (method, url, body, headers = {}) => {
    const raw = body instanceof Uint8Array;
    const r = await fetch(`${base}${url}`, {
      method,
      headers: { cookie, ...(body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
    const text = await r.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // Bytes, or a plain refusal.
    }
    return { status: r.status, json, text, type: r.headers.get('content-type') };
  };
  return { cookie, call };
}

async function seedCampaign() {
  console.log('Setting up a scratch database and the Worker…');
  wrangler(`d1 migrations apply tome --local --persist-to "${scratch}"`);
  sql(`
    INSERT INTO users (id, discord_id, username, display_name) VALUES ('dm', 'd-dm', 'thetexaswave', 'The DM'), ('p1', 'd-p1', 'ash', 'Ash'), ('p2', 'd-p2', 'bo', 'Bo');
    UPDATE dm_allowlist SET discord_id = 'd-dm' WHERE username = 'thetexaswave';
    INSERT INTO campaign_members (campaign_id, user_id, role) VALUES ('c1', 'dm', 'dm'), ('c1', 'p1', 'player'), ('c1', 'p2', 'player');
  `);
}

export { scratch, base, sleep, check, passed, seedCampaign, sql, startWorker, stopWorker, signIn, cleanup };

async function cleanup() {
  stopWorker();
  await sleep(1500);
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
