// Writes Marmadas's training record (dress_runs, dress_scenes) as JSONL, one line per scene the model
// dressed: what it was shown, every tool call it made, and how the DM judged it: their rating and
// comment, whether they undid it, and how much of what it placed is still on the map.
//
//   node scripts/dress/export.mjs            local database -> .dress-training/<date>.jsonl
//   node scripts/dress/export.mjs --remote   the deployed database
//   --good                                   only scenes worth learning from (rated up, or kept and not undone)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const remote = process.argv.includes('--remote');
const good = process.argv.includes('--good');
const query = (sql) => {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'tome', remote ? '--remote' : '--local', '--json', '--command', JSON.stringify(sql)], { encoding: 'utf8', shell: true, maxBuffer: 1 << 28 });
  return JSON.parse(out)[0].results;
};

const runs = query('SELECT * FROM dress_runs ORDER BY created_at');
const scenes = query("SELECT * FROM dress_scenes WHERE by = 'ai' ORDER BY run_id, n");
const alive = new Set(query("SELECT id FROM map_objects WHERE type = 'prop'").map((r) => r.id));
const byRun = new Map(runs.map((r) => [r.id, r]));

const lines = [];
for (const s of scenes) {
  const run = byRun.get(s.run_id);
  if (!run) continue;
  const added = JSON.parse(run.added);
  const kept = added.length ? added.filter((a) => alive.has(a.id)).length / added.length : null;
  const verdict = { rating: run.rating, comment: run.comment, undone: !!run.undone, kept };
  if (good && !(run.rating === 1 || (!run.undone && run.rating !== -1 && (kept ?? 0) >= 0.8))) continue;
  lines.push(JSON.stringify({
    run: run.id, map: run.map_id, mode: run.mode, request: run.request, biome: run.biome, layout: run.layout,
    scene: s.name, role: s.role, story: s.story, brief: s.brief, calls: JSON.parse(s.calls), placed: s.placed, rejected: s.rejected,
    verdict, at: new Date(run.created_at * 1000).toISOString(),
  }));
}

const dir = path.join(process.cwd(), '.dress-training');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `${new Date().toISOString().slice(0, 10)}${good ? '-good' : ''}${remote ? '-remote' : ''}.jsonl`);
fs.writeFileSync(file, lines.join('\n') + (lines.length ? '\n' : ''));
console.log(`${lines.length} scenes from ${runs.length} dressings -> ${file}`);
