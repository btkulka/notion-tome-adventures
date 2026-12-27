import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { RAW } from '../../src/features/module/__tests__/sample.mjs';
import { scratch, base, check, passed, seedCampaign, sql, startWorker, signIn, cleanup } from '../scratch-worker.mjs';

async function main() {
  await seedCampaign();
  // The journal table normally comes from the Notion import, after base migrations.
  const columns = { Name: 'title', 'Entry Type': 'select', Campaign: 'relation', Summary: 'rich_text',
    Notes: 'rich_text', Hidden: 'checkbox', Species: 'select', Relations: 'relation' };
  const schema = Object.fromEntries(Object.entries(columns).map(([name, type]) => [
    name, { id: name, name, type, [type]: type === 'select' ? { options: [] } : {} },
  ]));
  sql(`INSERT INTO content_tables (key, notion_database_id, name, schema) VALUES ('monsters', 'monsters', 'Monsters', '{}');
       INSERT INTO content_tables (key, notion_database_id, name, schema, owned)
       VALUES ('journal_entries', 'journal', 'Journal', '${JSON.stringify(schema)}', 1);
       ${fs.readFileSync('migrations/0011_journal.sql', 'utf8')}`);
  await startWorker();
  const dm = await signIn('dm');
  const player = await signIn('p1');
  const path = '/api/campaigns/c1/journal';
  const ws = new WebSocket(`${base.replace('http', 'ws')}/api/campaigns/c1/table`, { headers: { cookie: player.cookie } });
  try {
    const changed = Promise.withResolvers();
    const pinUpdate = Promise.withResolvers();
    ws.onmessage = e => {
      const msg = JSON.parse(String(e.data));
      if (msg.type === 'journal') changed.resolve(msg);
      if (msg.type === 'objects' && msg.upsert?.length) pinUpdate.resolve(msg);
    };
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    const created = await dm.call('POST', path, { entries: [
      { name: 'Chapel', type: 'Location', summary: 'Marsh', notes: 'secret', playerText: 'A bell rings.' },
      { name: 'Watcher', type: 'NPC', hidden: true },
    ] });
    check(created.status === 200, 'DM creates entries', created.text);
    const [a, b] = created.json.entries;
    const map = await dm.call('POST', '/api/campaigns/c1/maps', {
      name: 'Marsh', kind: 'overworld', width: 64, height: 64, terrain: {},
      objects: [{ id: 'chapel', type: 'pin', data: { journalEntryId: a.id } }],
    });
    const objects = '/api/maps/' + map.json.id + '/objects';
    check((await player.call('GET', objects)).json.objects[0].data.journalEntryId === null, 'map protects hidden journal ids');
    const pin = path + '?pin=chapel';
    check((await player.call('GET', pin)).json.entries.length === 0, 'pin cannot open hidden entry');
    const url = path + '/' + a.id;
    check((await player.call('GET', path)).json.entries.length === 0, 'hidden by default');
    check((await player.call('GET', url)).status === 404, 'hidden detail is missing');
    check((await dm.call('GET', path + '?view=player')).json.entries.length === 0, 'DM can preview the player journal');
    for (const method of ['POST', 'PUT', 'DELETE']) {
      check((await player.call(method, method === 'POST' ? path : url, {})).status === 403, 'player cannot ' + method);
    }
    check((await dm.call('PUT', url, { hidden: false, relations: [b.id] })).status === 200, 'DM reveals');
    const update = await Promise.race([changed.promise, new Promise(resolve => setTimeout(resolve, 3000))]);
    check(JSON.stringify(update) === '{"type":"journal"}', 'table refresh contains no DM data', update);
    for (const endpoint of [path, url, pin]) {
      const res = await player.call('GET', endpoint);
      const entry = res.json.entry ?? res.json.entries[0];
      check(entry?.playerText === 'A bell rings.' && entry.summary === 'Marsh' && !/notes|secret|hidden|Watcher/i.test(res.text)
        && !res.text.includes(b.id), 'player sees only known content at ' + endpoint, res.text);
    }
    check((await dm.call('GET', url)).json.entry.notes === 'secret', 'DM retains notes');
    await dm.call('PUT', url, { hidden: true });
    check((await player.call('GET', path)).json.entries.length === 0 && (await player.call('GET', url)).status === 404, 'hidden again');
    check((await dm.call('DELETE', url)).status === 200 && (await dm.call('GET', url)).status === 404, 'DM deletes');
    const outline = scratch + '/outline.json';
    fs.writeFileSync(outline, JSON.stringify(RAW));
    const args = ['node_modules/vite-node/vite-node.mjs', 'scripts/module/build.ts', '--', outline, '--base', base, '--campaign', 'c1'];
    execFileSync(process.execPath, [...args, '--plan'], { stdio: 'inherit' });
    execFileSync(process.execPath, args, { stdio: 'inherit' });
    const built = JSON.parse(fs.readFileSync(scratch + '/built.json', 'utf8'));
    const region = '/api/maps/' + built.region + '/objects';
    const chapel = (await dm.call('GET', region)).json.objects.find(o => o.id === built.pins.chapel.id);
    const journalId = built.journal['the-chapel'];
    check(chapel.data.journalEntryId === journalId && chapel.data.childMapId === built.sites['chapel-crypt'],
      'import keeps both the dungeon and the journal on the chapel pin', chapel.data);
    await dm.call('PUT', region, { objects: [{ ...chapel, hidden: false }] });
    const pushed = await Promise.race([pinUpdate.promise, new Promise(resolve => setTimeout(resolve, 3000))]);
    check(pushed?.upsert[0]?.data.journalEntryId === null && !JSON.stringify(pushed).includes(journalId),
      'live pin updates omit hidden journal ids');
    const card = path + '?pin=' + chapel.id;
    check((await player.call('GET', card)).json.entries.length === 0, 'import starts unknown');
    await dm.call('PUT', path + '/' + journalId, { hidden: false });
    const shared = await player.call('GET', card);
    check(shared.json.entries[0]?.playerText === 'A bell rings.' && !shared.text.includes('xxxx'),
      'revealed sample pin opens its player text without long DM notes');
    console.log(`All ${passed} checks passed.`);
  } finally {
    ws.close();
  }
}

main().catch(err => { console.error(err); process.exitCode = 1; }).finally(cleanup);
