// Plays Quilzen Quest in Discord end to end on this machine, with nothing
// real involved: `npm run quest:check`.
//
// Discord can't reach a Worker on localhost, so this stands in for it. It runs the
// real Worker (wrangler dev) on a scratch database in the temp folder, signs
// interactions with a key made for the run, and answers the Worker's calls to
// Discord from a small local server that remembers them. Your own local database
// and the real Discord are never touched.
//
// It checks what unit tests can't: the signature gate in the Worker runtime, the
// route, the quest's room and its alarm (a vote that reminds and closes by itself).
import { spawn, spawnSync } from 'node:child_process';
import { webcrypto as crypto } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'tome-quest-check-'));
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

let passed = 0;
function ok(what) {
  passed += 1;
  console.log(`  ok  ${what}`);
}
function check(condition, what, detail) {
  if (!condition) throw new Error(`${what}${detail === undefined ? '' : `\n      got: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
  ok(what);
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

// --- Discord's stand-in: answers what the bot sends and remembers it. It answers for
// D&D Beyond too: every character is a level 3 human fighter, except that 2099 is
// level 5 and 2404 does not exist. ---
const heard = [];
let made = 0;
const discord = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : null;
    const url = req.url ?? '';
    const sheet = url.match(/^\/character\/v5\/character\/(\d+)$/);
    if (sheet) {
      const exists = sheet[1] !== '2404';
      const data = { name: `Hero ${sheet[1]}`, race: { fullName: 'Human' }, classes: [{ level: sheet[1] === '2099' ? 5 : 3, isStartingClass: true, definition: { name: 'Fighter' } }], modifiers: {} };
      res.writeHead(exists ? 200 : 404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(exists ? { success: true, data } : { success: false }));
      return;
    }
    let kind = 'other';
    if (req.method === 'POST' && /\/channels\/[^/]+\/threads$/.test(url)) kind = 'thread';
    else if (req.method === 'POST' && /\/channels\/[^/]+\/messages$/.test(url)) kind = 'post';
    else if (req.method === 'PATCH' && /\/channels\/[^/]+\/messages\/[^/]+$/.test(url)) kind = 'edit';
    else if (req.method === 'PATCH' && /\/webhooks\/[^/]+\/[^/]+\/messages\/@original$/.test(url)) kind = 'reply';
    else if (req.method === 'POST' && /\/webhooks\/[^/]+\/[^/]+$/.test(url)) kind = 'followup';
    const id = kind === 'thread' ? `9${String(++made).padStart(5, '0')}` : kind === 'post' ? `8${String(++made).padStart(5, '0')}` : undefined;
    heard.push({ kind, url, body, id, auth: req.headers.authorization ?? null });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(id ? { id } : {}));
  });
});

/** Waits until Discord's stand-in has heard something matching, among what came after `from`. */
async function hears(what, match, from = 0, timeoutMs = 15000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const found = heard.slice(from).find(match);
    if (found) {
      ok(what);
      return found;
    }
    if (Date.now() > until) throw new Error(`${what}\n      Discord's stand-in never heard it. It heard: ${JSON.stringify(heard.slice(from).map((h) => [h.kind, h.body?.content ?? h.body?.embeds?.[0]?.title]))}`);
    await sleep(100);
  }
}

// --- The Worker under test. ---
let worker = null;
let base = '';
let keys = null;

async function startWorker(discordPort) {
  const port = await freePort();
  const inspector = await freePort();
  const vars = [`DISCORD_PUBLIC_KEY:${hex(await crypto.subtle.exportKey('raw', keys.publicKey))}`, 'DISCORD_BOT_TOKEN:check-token', `DISCORD_API_BASE:http://127.0.0.1:${discordPort}`, `DDB_API_BASE:http://127.0.0.1:${discordPort}`];
  const log = [];
  worker = spawn(`npx wrangler dev --port ${port} --inspector-port ${inspector} --persist-to "${scratch}" ${vars.map((v) => `--var ${v}`).join(' ')}`, {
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
      const res = await fetch(`${base}/api/me`);
      if (res.status === 401) return;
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

let sent = 0;
/** Sends an interaction as Discord would, signed with the run's key. */
async function interact(payload, { forge = false } = {}) {
  const body = JSON.stringify({ id: String(++sent), application_id: '700000000000000001', token: `token-${sent}`, guild_id: '600000000000000001', ...payload });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = hex(await crypto.subtle.sign('Ed25519', keys.privateKey, new TextEncoder().encode(timestamp + (forge ? 'x' : '') + body)));
  const res = await fetch(`${base}/api/discord/interactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Signature-Ed25519': signature, 'X-Signature-Timestamp': timestamp },
    body,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // A refusal is plain text.
  }
  return { status: res.status, json, text };
}

const CHANNEL = '500000000000000001';
const person = (n, username) => ({ member: { user: { id: `40000000000000000${n}`, username, global_name: username, avatar: null } } });
// The DM seeded in migrations/0001_init.sql, and six players.
const dm = person(0, 'thetexaswave');
const players = ['ana', 'bo', 'cy', 'di', 'ed', 'flo'].map((name, i) => person(i + 1, name));

const command = (who, channelId, sub, options = {}) =>
  interact({
    type: 2,
    channel_id: channelId,
    channel: { id: channelId, type: channelId === CHANNEL ? 0 : 11 },
    ...who,
    data: { name: 'quest', options: [{ type: 1, name: sub, options: Object.entries(options).map(([name, value]) => ({ name, value })) }] },
  });
const press = (who, channelId, customId) => interact({ type: 3, channel_id: channelId, channel: { id: channelId, type: 11 }, ...who, data: { component_type: 2, custom_id: customId } });
/** A player sends the form a button opened, with their D&D Beyond link in it. */
const submit = (who, channelId, customId, link) =>
  interact({ type: 5, channel_id: channelId, channel: { id: channelId, type: 11 }, ...who, data: { custom_id: customId, components: [{ type: 1, components: [{ type: 4, custom_id: 'link', value: link }] }] } });
const sheetLink = (n) => `https://www.dndbeyond.com/characters/${n}`;
const buttons = (message) => (message.components ?? []).flatMap((row) => row.components);
const described = (message) => message?.embeds?.[0]?.description ?? '';

async function main() {
  console.log(`Scratch database: ${scratch}`);
  wrangler(`d1 migrations apply tome --local --persist-to "${scratch}"`);
  // The Campaigns table comes from the Notion import, not a migration; this is its shape.
  const schema = {
    Campaign: { id: 'title', name: 'Campaign', type: 'title', title: {} },
    Description: { id: 'desc', name: 'Description', type: 'rich_text', rich_text: {} },
    Active: { id: 'actv', name: 'Active', type: 'checkbox', checkbox: {} },
  };
  // Environments too: the country a contract is set in. The journal is left out, so contracts go unsigned.
  const country = (name, n) => {
    const id = `00000000-0000-4000-8000-00000000000${n}`;
    const page = { object: 'page', id, properties: { Environment: { id: 'title', type: 'title', title: [{ type: 'text', text: { content: name, link: null }, plain_text: name }] } } };
    return `INSERT INTO content_rows (id, table_key, title, page, body, created_at, updated_at) VALUES ('${id}', 'environments', '${name}', '${JSON.stringify(page)}', '[]', 0, 0);`;
  };
  sql(
    [
      `INSERT INTO content_tables (key, notion_database_id, name, schema, owned) VALUES ('campaigns', '64f4ce8b-a6ce-4c93-a470-5b8f4eaa11c5', 'Campaigns', '${JSON.stringify(schema)}', 1);`,
      `INSERT INTO content_tables (key, notion_database_id, name, schema, owned) VALUES ('environments', '1e97c743-0000-4000-8000-000000000000', 'Environments', '${JSON.stringify({ Environment: { id: 'title', name: 'Environment', type: 'title', title: {} } })}', 0);`,
      ...['Any', 'Swamp', 'Forest', 'Arctic'].map(country),
    ].join('\n')
  );

  keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  const discordPort = await freePort();
  await new Promise((done) => discord.listen(discordPort, '127.0.0.1', done));
  await startWorker(discordPort);

  console.log('\nThe gate');
  const forged = await interact({ type: 1 }, { forge: true });
  check(forged.status === 401, 'a request Discord did not sign is turned away', forged.status);
  const ping = await interact({ type: 1 });
  check(ping.status === 200 && ping.json?.type === 1, "Discord's ping is answered", ping.text);

  console.log('\nSetting up');
  const stranger = await command(players[0], CHANNEL, 'setup');
  check(stranger.json?.data?.content === 'Only a DM can set up Quilzen Quest.', 'a player cannot set it up', stranger.text);
  const setup = await command(dm, CHANNEL, 'setup');
  check(/^Quilzen Quest now lives in <#500000000000000001>/.test(setup.json?.data?.content ?? ''), 'the DM links the channel, and the campaign is made', setup.text);
  check(setup.json.data.flags === 64, 'the answer is for the DM alone');
  const again = await command(dm, CHANNEL, 'setup');
  check(/already the home/.test(again.json?.data?.content ?? ''), 'setting up twice changes nothing', again.text);
  const nowhere = await command(dm, CHANNEL, 'setup', { countries: 'swamp | Nowhere' });
  check(nowhere.json?.data?.content === 'Tome has no Environment called Nowhere. It has: Swamp, Forest, Arctic.', 'a country Tome does not have is refused, with the ones it has', nowhere.text);
  const countries = await command(dm, CHANNEL, 'setup', { countries: 'swamp | forest' });
  check(countries.json?.data?.content === 'Contracts will be set in: Swamp, Forest.', 'the DM names the country contracts run through', countries.text);
  const level = await command(dm, CHANNEL, 'setup', { level: 3 });
  check(level.json?.data?.content === 'A character new to Quilzen starts at level 3.', 'the DM sets the level a new character starts at', level.text);

  console.log('\nGathering');
  let mark = heard.length;
  const opened = await command(dm, CHANNEL, 'open', { name: 'The Sunken Road' });
  check(opened.json?.type === 5, 'opening a quest answers "thinking…" within the three seconds', opened.text);
  const thread = await hears('a thread is opened in the channel', (h) => h.kind === 'thread' && h.url.includes(`/channels/${CHANNEL}/`) && h.body.name === 'The Sunken Road', mark);
  check(thread.auth === 'Bot check-token', 'the bot signs its own calls with its token', thread.auth);
  const gather = await hears('the gathering post goes into the thread', (h) => h.kind === 'post' && h.url.includes(`/channels/${thread.id}/`), mark);
  await hears('the DM is told where', (h) => h.kind === 'reply' && h.body.content === `The Sunken Road is gathering in <#${thread.id}>.`, mark);
  const [joinButton, , setOutButton] = buttons(gather.body);

  const asked = await press(players[0], thread.id, joinButton.custom_id);
  const field = asked.json?.data?.components?.[0]?.components?.[0];
  check(asked.json?.type === 9 && /^qq:seat:/.test(asked.json.data.custom_id) && field?.custom_id === 'link' && field.value === undefined, 'taking a seat asks the player who they bring', asked.text);
  const seatForm = asked.json.data.custom_id;

  mark = heard.length;
  const scribble = await submit(players[0], thread.id, seatForm, 'my character is Ana');
  check(scribble.json?.type === 6, 'the form answers "working" within the three seconds', scribble.text);
  await hears('what is not a D&D Beyond link is refused, to the player alone', (h) => h.kind === 'followup' && h.body.flags === 64 && /^That is not a D&D Beyond character link\./.test(h.body.content ?? ''), mark);
  mark = heard.length;
  await submit(players[0], thread.id, seatForm, sheetLink(2404));
  await hears('a sheet D&D Beyond does not have is refused', (h) => h.kind === 'followup' && h.body.content === 'D&D Beyond has no character at that link.', mark);
  mark = heard.length;
  await submit(players[0], thread.id, seatForm, sheetLink(2099));
  await hears('a new character above the starting level is refused', (h) => h.kind === 'followup' && h.body.content === 'A character new to Quilzen starts at level 3. Hero 2099 is level 5.', mark);

  mark = heard.length;
  for (const [i, player] of players.entries()) await submit(player, thread.id, seatForm, sheetLink(2001 + i));
  const roster = await hears('six players take seats, and the gathering post is redrawn with their characters', (h) => h.kind === 'reply' && (described(h.body).match(/◆/g) ?? []).length === 6, mark);
  check(/◆ <@400000000000000001> as \*\*Hero 2001\*\*, level 3 Human Fighter/.test(described(roster.body)), 'each seat shows the character read from D&D Beyond', described(roster.body));
  const again2 = await press(players[0], thread.id, joinButton.custom_id);
  check(/^You already have a seat\./.test(again2.json?.data?.content ?? ''), 'a seated player is not asked again', again2.text);
  const seventh = await press(dm, thread.id, joinButton.custom_id);
  check(seventh.json?.data?.content === 'All 6 seats are taken.', 'a seventh is turned away', seventh.text);
  const mutiny = await press(players[0], thread.id, setOutButton.custom_id);
  check(mutiny.json?.data?.content === 'Only a DM can close the party.', 'a player cannot close the party', mutiny.text);
  mark = heard.length;
  const setOut = await press(dm, thread.id, setOutButton.custom_id);
  check(setOut.json?.type === 7 && described(setOut.json.data).startsWith('The party is made up') && setOut.json.data.components.length === 0, 'the DM closes the party', setOut.text);

  console.log('\nThe road');
  const titled = (title) => (h) => h.kind === 'post' && h.body.embeds?.[0]?.title === title;
  /** Four of the six press the first button, which settles any vote. */
  const partyTakesFirst = async (post) => {
    let last = null;
    for (const player of players.slice(0, 4)) last = await press(player, thread.id, buttons(post.body)[0].custom_id);
    return last;
  };
  const board = await hears('three contracts go up, without being asked for', titled('Which contract does the party take in Quilzen?'), mark);
  check(buttons(board.body).length === 3 && buttons(board.body).every((b) => /^(Swamp|Forest) · (short|middling|long) road · (low|middling|high) danger$/.test(b.label)), 'each is set in the country the DM named', buttons(board.body).map((b) => b.label));
  mark = heard.length;
  const taken = await partyTakesFirst(board);
  check(/Chosen: \*\*/.test(described(taken.json?.data)), 'the party takes one', taken.text);
  const ways = await hears('the road is laid and the ways out of Quilzen are put to the party', titled('Which road out of Quilzen?'), mark);
  const roads = buttons(ways.body).map((b) => b.label);
  check(/^Road 1: an? /.test(roads[0]) && roads[roads.length - 1] === 'Turn back for Quilzen', 'each road says what lies down it, and the party may turn back', roads);
  mark = heard.length;
  await partyTakesFirst(ways);
  const site = await hears('the party reaches the site it chose', (h) => h.kind === 'post' && /Stage 1 of [579] · (Swamp|Forest)/.test(described(h.body)), mark);
  const settleButtons = buttons(site.body);
  const meddler = await press(players[0], thread.id, settleButtons[0].custom_id);
  check(meddler.json?.data?.content === 'Only a DM can say how it ended.', 'a player cannot say how it ended', meddler.text);
  mark = heard.length;
  const settled = await press(dm, thread.id, settleButtons[0].custom_id);
  check(settled.json?.type === 7 && settled.json.data.components.length === 0 && /\*\*The party (won|moved on)\.\*\*/.test(described(settled.json.data)), 'the DM settles it', settled.text);
  await hears('and the ways on are put to the party', titled('Which way on?'), mark);

  console.log('\nA question of the DM\'s own');
  mark = heard.length;
  const question = await command(dm, thread.id, 'poll', { question: 'Parley or ambush?', options: 'Parley | Ambush | Wait for dark' });
  check(question.json?.type === 5, 'the DM puts a choice to the party', question.text);
  const vote = await hears('the vote is posted with a button per choice', (h) => titled('Parley or ambush?')(h) && buttons(h.body).length === 3, mark);
  const ambush = buttons(vote.body)[1].custom_id;
  const outsider = await press(dm, thread.id, ambush);
  check(/Only the party votes/.test(outsider.json?.data?.content ?? ''), 'someone without a seat cannot vote', outsider.text);
  let tallied = null;
  for (const player of players.slice(0, 3)) tallied = await press(player, thread.id, ambush);
  check(/3 of 6 have chosen/.test(described(tallied.json?.data)), 'three of six choose and the count follows', tallied.text);
  mark = heard.length;
  const fourth = await press(players[3], thread.id, ambush);
  check(/Chosen: \*\*Ambush\*\*/.test(described(fourth.json?.data)) && fourth.json.data.components.length === 0, 'the fourth makes it certain, and the vote closes early', fourth.text);
  await hears('the thread is told the result', (h) => h.kind === 'post' && h.body.content === 'The party chose **Ambush**.', mark);
  const status = await command(players[4], thread.id, 'status');
  const standing = status.json?.data?.content ?? '';
  check(/\*\*The Sunken Road\*\* · under way, 6 of 6 seats/.test(standing) && /Contract: (Swamp|Forest) · /.test(standing) && /Open vote: \*\*Which way on\?\*\*/.test(standing), 'anyone can ask where the quest stands', status.text);

  console.log('\nA vote nobody answers (the room\'s own alarm)');
  // A turn of a few seconds can't be asked for through Discord, so it is set in the scratch database.
  stopWorker();
  await sleep(1500);
  sql("UPDATE quests SET turn_hours = 0.0025 WHERE status = 'underway';");
  await startWorker(discordPort);
  mark = heard.length;
  await command(dm, thread.id, 'poll', { question: 'Fight or flee?', options: 'Fight | Flee' });
  const second = await hears('a second vote is posted', (h) => h.kind === 'post' && h.body.embeds?.[0]?.title === 'Fight or flee?', mark);
  const reminder = await hears('at half time the room reminds everyone who has not chosen', (h) => h.kind === 'post' && /the party is waiting on your choice/.test(h.body.content ?? ''), mark, 20000);
  check(reminder.body.allowed_mentions?.users?.length === 6 && reminder.body.message_reference?.message_id === second.id, 'the reminder pings only them, under the vote', reminder.body);
  await hears('at the deadline the room redraws the vote as closed', (h) => h.kind === 'edit' && h.url.endsWith(`/messages/${second.id}`) && /Chosen: \*\*/.test(described(h.body)), mark, 30000);
  await hears('and rolls for it, since nobody chose', (h) => h.kind === 'post' && /^Nobody chose before the deadline\. A d2 came up [12]\. The party takes \*\*(Fight|Flee)\*\*\.$/.test(h.body.content ?? ''), mark, 30000);

  console.log(`\nAll ${passed} checks passed.`);
}

main()
  .catch((err) => {
    console.error(`\nFAILED: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    stopWorker();
    discord.close();
    await sleep(1500);
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  });
