// Runs storyboards end to end on this machine: `npm run storyboard:check`.
//
// It starts the real Worker (wrangler dev) on a scratch database in the temp folder, seeds a
// campaign with a DM and two players, signs each in with the local dev sign-in, and checks
// what unit tests can't: who may read and change which storyboard or page, pictures through
// R2, and the TableRoom over real WebSockets (the DM presenting and playing a scene, players
// voting, rolling and moving tokens, and never seeing the script or a hidden widget). Your
// own local database is never touched; nothing calls Anthropic or Gemini.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'tome-storyboard-check-'));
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

/** A live-table socket as `who`, remembering every storyboard view it is sent. */
function socket(who) {
  const views = [];
  const ws = new WebSocket(`${base.replace('http', 'ws')}/api/campaigns/c1/table`, { headers: { cookie: who.cookie } });
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(String(e.data));
    if (msg.type === 'story') views.push(msg.view);
  });
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', () => reject(new Error('the table socket would not open')));
  });
  return {
    opened,
    views,
    send: (command) => ws.send(JSON.stringify({ type: 'story', command })),
    close: () => ws.close(),
    /** The next view after `from` that matches. */
    async next(match, from, what) {
      const until = Date.now() + 8000;
      for (;;) {
        const found = views.slice(from).find(match);
        if (found !== undefined) return found;
        if (Date.now() > until) throw new Error(`${what}: never came. Last view: ${JSON.stringify(views.at(-1))?.slice(0, 400)}`);
        await sleep(50);
      }
    },
  };
}

const SCRIPT = [
  'Rain on the docks.',
  '> Halga left (wary)',
  "Halga: You're late.",
  '? What do you say?',
  '* Sorry -> sorry',
  '* Nothing -> lean',
  '# lean',
  '! Intimidation DC 14 -> cowed | angry',
  '# cowed',
  '{reveal Ledger}',
  'Halga: Fine. Take it. A door slams.',
  '-> end',
  '# angry',
  '{Alarm +2}',
  'Halga (angry): Guards!',
  '-> end',
  '# sorry',
  'Halga: Apology noted.',
].join('\n');

const DOC = {
  cast: [{ id: 'halga', name: 'Halga', portrait: null, expressions: {} }],
  stages: [{ id: 's1', name: 'Harbour', backdrop: null, script: SCRIPT }],
  nodes: [
    { id: 'stage', kind: 'stage', x: 0, y: 0, w: 480, h: 270, hidden: false, data: { stageId: 's1' } },
    { id: 'alarm', kind: 'counter', x: 520, y: 0, w: 200, h: 110, hidden: false, data: { label: 'Alarm', value: 0, min: 0, max: 5 } },
    { id: 'ledger', kind: 'note', x: 520, y: 140, w: 220, h: 150, hidden: true, data: { title: 'Ledger', text: 'Paid by the Boneheart' } },
    { id: 'ash', kind: 'token', x: 0, y: 320, w: 96, h: 116, hidden: false, data: { name: 'Ash', playersMove: true } },
    { id: 'guard', kind: 'token', x: 120, y: 320, w: 96, h: 116, hidden: false, data: { name: 'Guard' } },
    { id: 'luck', kind: 'dice', x: 260, y: 320, w: 180, h: 120, hidden: false, data: { label: 'Luck', formula: '1d6' } },
  ],
  edges: [{ id: 'e1', from: 'alarm', to: 'ledger', label: 'hides', hidden: false }],
};

async function main() {
  console.log('Setting up a scratch database and the Worker…');
  wrangler(`d1 migrations apply tome --local --persist-to "${scratch}"`);
  sql(`
    INSERT INTO users (id, discord_id, username, display_name) VALUES ('dm', 'd-dm', 'thetexaswave', 'The DM'), ('p1', 'd-p1', 'ash', 'Ash'), ('p2', 'd-p2', 'bo', 'Bo');
    UPDATE dm_allowlist SET discord_id = 'd-dm' WHERE username = 'thetexaswave';
    INSERT INTO campaign_members (campaign_id, user_id, role) VALUES ('c1', 'dm', 'dm'), ('c1', 'p1', 'player'), ('c1', 'p2', 'player');
  `);
  await startWorker();
  const dm = await signIn('dm');
  const ash = await signIn('p1');
  const bo = await signIn('p2');

  console.log('\nWho may read and change what');
  let r = await dm.call('POST', '/api/campaigns/c1/storyboards', { title: 'The harbour' });
  check(r.status === 200 && r.json.storyboard.kind === 'board' && r.json.storyboard.audience === 'dms', "a DM's new storyboard is a board for the DMs", r.json);
  const board = r.json.storyboard;
  r = await dm.call('PUT', `/api/storyboards/${board.id}`, { version: board.version, doc: DOC });
  check(r.status === 200 && r.json.storyboard.doc.nodes.length === 6 && r.json.storyboard.version === board.version + 1, 'the DM saves the board', r.json);
  const saved = r.json.storyboard;
  r = await dm.call('PUT', `/api/storyboards/${board.id}`, { version: board.version, title: 'Stale' });
  check(r.status === 409, 'a save from an old version is refused', r.status);
  r = await ash.call('GET', `/api/storyboards/${board.id}`);
  check(r.status === 404, "a player can't read the DM's board, script and all", r.status);
  r = await ash.call('GET', '/api/campaigns/c1/storyboards');
  check(r.status === 200 && !r.json.storyboards.some((s) => s.id === board.id), "nor see it in the list", r.json);

  r = await ash.call('POST', '/api/campaigns/c1/storyboards', { title: 'Clues', kind: 'board', doc: { stages: [{ name: 'Sneaky' }], nodes: [{ kind: 'stage' }, { kind: 'note', data: { title: 'Halga lies' } }] } });
  const page = r.json.storyboard;
  check(r.status === 200 && page.kind === 'page' && page.audience === 'private' && page.doc.stages.length === 0 && page.doc.nodes.length === 1, "a player's is a private page, with no stages", r.json);
  r = await bo.call('GET', `/api/storyboards/${page.id}`);
  check(r.status === 404, "another player can't read a private page", r.status);
  r = await ash.call('PUT', `/api/storyboards/${page.id}`, { version: page.version, audience: 'party' });
  check(r.status === 200 && r.json.storyboard.audience === 'party', 'its owner shares it with the party', r.json);
  r = await bo.call('GET', `/api/storyboards/${page.id}`);
  check(r.status === 200 && r.json.storyboard.canEdit === false, 'the party reads it', r.json);
  r = await bo.call('PUT', `/api/storyboards/${page.id}`, { version: r.json.storyboard.version, title: 'Mine now' });
  check(r.status === 403, 'but cannot change it', r.status);
  r = await ash.call('PUT', `/api/storyboards/${page.id}`, { version: page.version + 1, audience: 'party-edit' });
  r = await bo.call('PUT', `/api/storyboards/${page.id}`, { version: r.json.storyboard.version, title: 'Our clues' });
  check(r.status === 200 && r.json.storyboard.title === 'Our clues', 'shared to change, the party can', r.json);
  r = await bo.call('PUT', `/api/storyboards/${page.id}`, { version: r.json.storyboard.version, audience: 'private' });
  check(r.status === 403, 'only the owner changes who sees it', r.status);
  r = await dm.call('GET', '/api/campaigns/c1/storyboards');
  check(r.json.storyboards.some((s) => s.id === page.id && s.ownerName === 'Ash'), "the DM sees the shared page, with whose it is", r.json);

  console.log('\nPictures');
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  r = await ash.call('POST', '/api/campaigns/c1/story-images?name=dot', png, { 'Content-Type': 'image/png' });
  check(r.status === 200 && r.json.image.url.startsWith('/api/story-images/'), 'a player uploads a picture', r.json ?? r.text);
  const img = r.json.image;
  r = await bo.call('GET', img.url);
  check(r.status === 200 && r.type === 'image/png', 'any member can see it', r.status);
  r = await ash.call('POST', '/api/campaigns/c1/story-images', new TextEncoder().encode('<svg/>'), { 'Content-Type': 'image/svg+xml' });
  check(r.status === 400, 'an SVG is refused', r.status);
  r = await ash.call('POST', '/api/campaigns/c1/story-images/generate', { prompt: 'a face' });
  check(r.status === 403, 'only a DM can have one drawn', r.status);
  r = await dm.call('POST', '/api/campaigns/c1/story-images/generate', { prompt: 'a face' });
  check(r.status === 500 && /GEMINI_API_KEY/.test(r.json?.error ?? ''), 'without a Gemini key, drawing says so', r.json);
  r = await bo.call('DELETE', `/api/story-images/${img.id}`);
  check(r.status === 403, "a player can't delete someone else's picture", r.status);

  console.log('\nAt the table');
  const dmWs = socket(dm);
  const ashWs = socket(ash);
  const boWs = socket(bo);
  await Promise.all([dmWs.opened, ashWs.opened, boWs.opened]);
  await sleep(300);
  let a = ashWs.views.length;
  let d = dmWs.views.length;
  ashWs.send({ op: 'present', board: { id: 'x', title: 'Hijack', doc: DOC } });
  await sleep(400);
  check(ashWs.views.slice(a).every((v) => v === null), "a player can't put a storyboard up", ashWs.views.slice(a));

  dmWs.send({ op: 'present', board: { id: saved.id, title: saved.title, doc: saved.doc } });
  let view = await ashWs.next((v) => v?.stage?.line, a, 'the players get the scene');
  check(view.stage.line.text === 'Rain on the docks.' && view.dm === undefined, 'players get the first line, and no script', view.stage);
  check(!JSON.stringify(view).includes('Guards!') && !view.nodes.some((n) => n.id === 'ledger') && view.edges.length === 0, "nor a hidden widget, nor a line to one", view.nodes.map((n) => n.id));
  const dmView = await dmWs.next((v) => v?.dm, d, "the DM's view");
  check(dmView.dm.beats.length > 10 && dmView.nodes.find((n) => n.id === 'ledger')?.secret === true, 'the DM gets the script, and the hidden widget marked', dmView.dm.beats.length);

  a = ashWs.views.length;
  dmWs.send({ op: 'next' });
  dmWs.send({ op: 'next' });
  view = await ashWs.next((v) => v?.stage?.choice, a, 'the choice');
  check(view.stage.actors[0]?.name === 'Halga' && view.stage.choice.prompt === 'What do you say?', 'Halga came on, and the choice is up', view.stage);
  a = ashWs.views.length;
  ashWs.send({ op: 'next' });
  ashWs.send({ op: 'vote', option: 1 });
  boWs.send({ op: 'vote', option: 1 });
  view = await ashWs.next((v) => v?.stage?.choice?.options[1].voters.length === 2, a, 'the votes');
  check(view.stage.choice.options[1].voters.sort().join() === 'Ash,Bo', "players' votes show by name, and a player can't move the scene on", view.stage.choice);
  a = ashWs.views.length;
  dmWs.send({ op: 'choose', option: 1 });
  view = await ashWs.next((v) => v?.stage?.check, a, 'the check');
  ashWs.send({ op: 'checkRoll', mod: 4 });
  view = await ashWs.next((v) => v?.stage?.check?.rolls.length === 1, a, 'the roll');
  const roll = view.stage.check.rolls[0];
  check(roll.name === 'Ash' && roll.total === roll.d20 + 4 && roll.d20 >= 1 && roll.d20 <= 20, 'a player rolls the check on the table\'s dice', roll);
  a = ashWs.views.length;
  dmWs.send({ op: 'resolve', pass: true });
  view = await ashWs.next((v) => v?.nodes.some((n) => n.id === 'ledger'), a, 'the reveal');
  check(view.stage.line.text === 'Fine. Take it. A door slams.' && view.edges.length === 1, 'success: the script reveals the ledger, and its line with it', view.edges);

  a = ashWs.views.length;
  ashWs.send({ op: 'move', nodeId: 'guard', x: 999, y: 999 });
  ashWs.send({ op: 'move', nodeId: 'ash', x: 40, y: 400 });
  ashWs.send({ op: 'set', nodeId: 'alarm', patch: { value: 5 } });
  boWs.send({ op: 'roll', nodeId: 'luck' });
  view = await ashWs.next((v) => v?.nodes.find((n) => n.id === 'luck')?.data.last, a, 'the dice');
  check(view.nodes.find((n) => n.id === 'ash').x === 40 && view.nodes.find((n) => n.id === 'guard').x === 120, 'a player moves the token they may, not the other', view.nodes.filter((n) => n.kind === 'token'));
  check(view.nodes.find((n) => n.id === 'alarm').data.value === 0, "nor sets the DM's counter", view.nodes.find((n) => n.id === 'alarm'));
  const last = view.nodes.find((n) => n.id === 'luck').data.last;
  check(last.by === 'Bo' && last.total >= 1 && last.total <= 6, 'anyone rolls the dice widget, for everyone to see', last);

  console.log('\nThe table remembers');
  dmWs.close();
  ashWs.close();
  boWs.close();
  const again = socket(bo);
  await again.opened;
  view = await again.next((v) => v?.stage, 0, 'the view on reconnecting');
  check(view.stage.line.text === 'Fine. Take it. A door slams.' && view.nodes.find((n) => n.id === 'ash').x === 40, 'a player joining late gets the scene where it stands', view.stage.line);
  stopWorker();
  await sleep(1500);
  await startWorker();
  const restarted = socket(await signIn('p2'));
  await restarted.opened;
  view = await restarted.next((v) => v?.stage, 0, 'the view after a restart');
  check(view.title === 'The harbour' && view.stage.line.text === 'Fine. Take it. A door slams.', 'it survives the Worker restarting (the board is kept in pieces in storage)', view?.title);
  restarted.close();
  again.close();

  console.log(`\nAll ${passed} checks passed.`);
}

main()
  .catch((err) => {
    console.error(`\nFAILED: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    stopWorker();
    await sleep(1500);
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  });
