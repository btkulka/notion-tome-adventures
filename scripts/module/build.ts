// Builds an adventure module into a campaign from its outline (src/features/module):
//
//   npm run module -- .modules/<slug>/outline.json --plan              what would be made; nothing is written
//   npm run module -- .modules/<slug>/outline.json --campaign <id>     makes it
//
// It signs in to the local Worker (npm start, or npm run dev:api) with the dev
// sign-in as the DM and uses the same routes the app does. What it made is kept
// beside the outline in built.json, by key, so a second run changes journal
// entries in place and leaves maps and storyboards the DM may have edited alone:
//
//   --only journal,region,sites,encounters,storyboards   some of it
//   --rebuild                                            make maps and storyboards again (the old ones are deleted)
//   --base http://127.0.0.1:8787   --user <user id>      another Worker, another DM
//
// The .claude/skills/tome-module skill is how an outline gets written and approved.
import fs from 'node:fs';
import path from 'node:path';
import type { FoeLike } from '../../src/features/maps/battle/tokens';
import { buildEncounter, buildRegion, buildSite, buildStoryboard, journalRows, type FoeLookup, type MapPayload } from '../../src/features/module/build';
import { checkOutline, describeOutline, foesOf, type FoeDraft } from '../../src/features/module/outline';

const PARTS = ['journal', 'region', 'sites', 'encounters', 'storyboards'] as const;
type Part = (typeof PARTS)[number];

interface Built {
  campaignId: string;
  journal: Record<string, string>;
  region: string | null;
  pins: Record<string, { id: string; x: number; y: number }>;
  sites: Record<string, string>;
  encounters: Record<string, string>;
  storyboards: Record<string, string>;
}

function args() {
  const argv = process.argv.slice(2).filter((a) => a !== '--');
  const flag = (name: string) => argv.includes(`--${name}`);
  const value = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const file = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && ['--campaign', '--only', '--base', '--user'].includes(argv[i - 1])));
  const only = value('only')?.split(',').map((s) => s.trim()).filter((s): s is Part => PARTS.includes(s as Part));
  return { file, plan: flag('plan'), rebuild: flag('rebuild'), campaign: value('campaign'), base: (value('base') ?? 'http://127.0.0.1:8787').replace(/\/$/, ''), user: value('user'), only: only?.length ? only : [...PARTS] };
}

const fail = (message: string): never => {
  console.error(`\n${message}`);
  process.exit(1);
};

/** Calls as the DM, once signed in. */
async function signIn(base: string, userId?: string) {
  let users: { id: string; username: string; isDm: boolean }[];
  try {
    const res = await fetch(`${base}/auth/dev`);
    if (res.status === 404) return fail(`${base} has the dev sign-in off (DEV_LOGIN=1 in .dev.vars turns it on, locally only).`);
    users = ((await res.json()) as { users: typeof users }).users;
  } catch {
    return null;
  }
  const who = userId ? users.find((u) => u.id === userId) : users.find((u) => u.isDm);
  if (!who) return fail(userId ? `No user ${userId} on ${base}.` : `No DM has signed in on ${base} yet.`);
  const res = await fetch(`${base}/auth/dev`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: who.id }) });
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
  if (!res.ok || !cookie) return fail(`Could not sign in as ${who.username}: ${res.status}`);
  const call = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const r = await fetch(`${base}${url}`, { method, headers: { cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // A plain refusal.
    }
    if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${(json as { error?: string } | null)?.error ?? text.slice(0, 200)}`);
    return json as T;
  };
  return { who, call };
}

interface Monster {
  id: string;
  name: string;
  size: string | null;
  imageUrl: string | null;
}

/** The bestiary by name, forgiving of plurals and case: "Goblins" finds "Goblin". */
function bestiaryLookup(monsters: Monster[]) {
  const byName = new Map(monsters.map((m) => [m.name.toLowerCase(), m]));
  const find = (name: string) => {
    const n = name.trim().toLowerCase();
    return byName.get(n) ?? byName.get(n.replace(/ies$/, 'y')) ?? byName.get(n.replace(/(ch|sh|s|x)es$/, '$1')) ?? byName.get(n.replace(/s$/, '')) ?? byName.get(n.replace(/men$/, 'man'));
  };
  const lookup: FoeLookup = (foe: FoeDraft): FoeLike => {
    const m = find(foe.bestiary ?? foe.name);
    return { id: m?.id ?? null, name: foe.name, quantity: foe.quantity, imageUrl: m?.imageUrl ?? null, size: m?.size ?? null };
  };
  return { find, lookup };
}

async function main() {
  const a = args();
  if (!a.file) return fail('Which outline? npm run module -- .modules/<slug>/outline.json [--plan] [--campaign <id>]');
  const file = path.resolve(a.file);
  if (!fs.existsSync(file)) return fail(`No outline at ${file}`);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return fail(`${file} is not JSON: ${(err as Error).message}`);
  }
  const { outline, problems, notes } = checkOutline(raw);
  const slug = outline.module.slug;

  console.log(describeOutline(outline));
  if (notes.length) console.log(`\nWorth knowing:\n${notes.map((n) => `  - ${n}`).join('\n')}`);
  if (problems.length) console.log(`\nTo fix before it can be built:\n${problems.map((p) => `  - ${p}`).join('\n')}`);

  const dm = await signIn(a.base, a.user);
  if (!dm) {
    if (a.plan) {
      console.log(`\nTome's Worker isn't answering at ${a.base}, so creatures weren't checked against the bestiary (npm start runs it).`);
      process.exit(problems.length ? 1 : 0);
    }
    return fail(`Tome's Worker isn't answering at ${a.base}. Start it (npm start) and run this again.`);
  }
  const { monsters } = await dm.call<{ monsters: Monster[] }>('POST', '/api/notion/bestiary', {});
  const { find, lookup } = bestiaryLookup(monsters);
  const names = foesOf(outline);
  const unknown = names.filter((n) => !find(n));
  console.log(`\nBestiary: ${names.length - unknown.length} of ${names.length} creatures found.`);
  if (unknown.length) console.log(`  Not found (they get a plain token, no stat block; give them "bestiary": "<its name>" to tie them to one):\n${unknown.map((n) => `  - ${n}`).join('\n')}`);

  const { campaigns } = await dm.call<{ campaigns: { campaignId: string; role: string }[] }>('GET', '/api/campaigns/mine');
  const mine = campaigns.filter((c) => c.role === 'dm').map((c) => c.campaignId);
  const titles = new Map<string, string>();
  try {
    const listed = await dm.call<{ campaigns: { id: string; name: string }[] }>('POST', '/api/notion/fetch-campaigns', {});
    for (const c of listed.campaigns ?? []) titles.set(c.id, c.name);
  } catch {
    // Ids alone will do.
  }
  const named = (id: string) => `${titles.get(id) ?? 'a campaign'} (${id})`;

  if (a.plan) {
    console.log(`\nCampaigns ${dm.who.username} runs here: ${mine.map(named).join('; ') || 'none'}`);
    console.log(problems.length ? '\nNot ready: fix the outline first.' : '\nReady to build. Nothing was written.');
    process.exit(problems.length ? 1 : 0);
  }
  if (problems.length) return fail('Not built: fix the outline first.');
  const wanted = a.campaign?.toLowerCase();
  const campaignId = wanted ? mine.find((id) => id.toLowerCase() === wanted || titles.get(id)?.toLowerCase() === wanted) : mine.length === 1 ? mine[0] : undefined;
  if (!campaignId) return fail(`Which campaign? --campaign <id or name>. ${dm.who.username} runs: ${mine.map(named).join('; ') || 'none (claim one in the app first)'}`);

  const builtFile = path.join(path.dirname(file), 'built.json');
  const built: Built = fs.existsSync(builtFile) ? JSON.parse(fs.readFileSync(builtFile, 'utf8')) : { campaignId, journal: {}, region: null, pins: {}, sites: {}, encounters: {}, storyboards: {} };
  if (built.campaignId !== campaignId) return fail(`This outline was already built into ${named(built.campaignId)}. Building it into another campaign needs its own folder (copy the outline), so built.json keeps one campaign's ids.`);
  const save = () => fs.writeFileSync(builtFile, `${JSON.stringify(built, null, 2)}\n`);
  const campaign = `/api/campaigns/${encodeURIComponent(campaignId)}`;
  console.log(`\nBuilding into ${named(campaignId)} as ${dm.who.username}…`);

  /** Whether a map made earlier is still there (the DM may have deleted it). */
  const mapExists = async (id: string | null | undefined) => {
    if (!id) return false;
    try {
      await dm.call('GET', `/api/maps/${id}`);
      return true;
    } catch {
      return false;
    }
  };
  /** Makes a map unless it's already there; with --rebuild the old one goes first. */
  const makeMap = async (what: string, existing: string | null | undefined, payload: () => MapPayload & { parentMapId?: string | null; parentPinId?: string | null }): Promise<{ id: string; made: boolean }> => {
    if (await mapExists(existing)) {
      if (!a.rebuild) {
        console.log(`  kept    ${what} (already made; --rebuild makes it again)`);
        return { id: existing!, made: false };
      }
      await dm.call('DELETE', `/api/maps/${existing}`);
    }
    const { id } = await dm.call<{ id: string }>('POST', `${campaign}/maps`, payload());
    console.log(`  made    ${what}`);
    return { id, made: true };
  };
  const report = (lines: string[]) => lines.forEach((n) => console.log(`          - ${n}`));

  if (a.only.includes('journal')) {
    const rows = journalRows(outline);
    // Entries the DM deleted since are made again rather than failing the lot.
    const { entries: existing } = await dm.call<{ entries: { id: string }[] }>('GET', `${campaign}/journal`);
    const alive = new Set(existing.map((e) => e.id));
    for (const [key, id] of Object.entries(built.journal)) if (!alive.has(id)) delete built.journal[key];
    const { entries } = await dm.call<{ entries: { id: string; created: boolean }[] }>('POST', `${campaign}/journal`, {
      entries: rows.map((r) => ({ id: built.journal[r.key], name: r.name, type: r.type, summary: r.summary, playerText: r.playerText, notes: r.notes, species: r.species, hidden: r.hidden })),
    });
    rows.forEach((r, i) => (built.journal[r.key] = entries[i].id));
    save();
    // Ties between entries, now that each has an id.
    const tied = rows.filter((r) => r.related.length);
    if (tied.length) {
      await dm.call('POST', `${campaign}/journal`, {
        entries: tied.map((r) => ({ id: built.journal[r.key], name: r.name, type: r.type, relations: r.related.map((k) => built.journal[k]).filter(Boolean) })),
      });
    }
    console.log(`  journal ${entries.filter((e) => e.created).length} new, ${entries.filter((e) => !e.created).length} updated`);
  }

  if (a.only.includes('region') && outline.region) {
    const region = buildRegion(outline.region, slug, () => crypto.randomUUID(), built.journal);
    const { id, made } = await makeMap(`region  ${outline.region.name} (${region.map.width} × ${region.map.height}, ${Object.keys(region.pins).length} places)`, built.region, () => region.map);
    if (made) {
      built.region = id;
      built.pins = region.pins;
      report(region.notes);
      save();
    }
  }

  /** Hangs a battle map under its place's pin, and points the pin at it. */
  const site = (place?: string) => (place && built.region && built.pins[place] ? { parentMapId: built.region, parentPinId: built.pins[place].id } : { parentMapId: built.region, parentPinId: null });
  const linkPin = async (place: string | undefined, name: string, pinType: string, mapId: string) => {
    const pin = place ? built.pins[place] : undefined;
    if (!pin || !built.region) return;
    const key = placeOf(place)?.journal;
    const journalEntryId = key ? built.journal[key] ?? null : null;
    await dm.call('PUT', `/api/maps/${built.region}/objects`, {
      objects: [{ id: pin.id, type: 'pin', x: pin.x, y: pin.y, z: 0, rot: 0, hidden: true, data: { pinType, name, journalEntryId, notionLocationId: null, childMapId: mapId, autoReveal: true } }],
    });
  };
  const placeOf = (key?: string) => outline.region?.places.find((p) => p.key === key);

  if (a.only.includes('sites')) {
    for (const s of outline.sites) {
      const b = buildSite(s, slug, lookup);
      const { id, made } = await makeMap(`dungeon ${s.name} (${b.map.width} × ${b.map.height}, ${s.rooms.length} rooms, ${b.placed} of ${b.wanted} creatures)`, built.sites[s.key], () => ({ ...b.map, ...site(s.place) }));
      if (!made) continue;
      built.sites[s.key] = id;
      report(b.notes);
      // A place with several maps opens the first made; the rest hang under the region.
      const p = placeOf(s.place);
      if (p) await linkPin(s.place, p.name, p.pinType, id);
      save();
    }
  }

  if (a.only.includes('encounters')) {
    for (const e of outline.encounters) {
      const b = buildEncounter(e, slug, lookup);
      const { id, made } = await makeMap(`fight   ${e.name} (${e.layout}, ${b.placed} of ${b.wanted} creatures)`, built.encounters[e.key], () => ({ ...b.map, ...site(e.place) }));
      if (!made) continue;
      built.encounters[e.key] = id;
      report(b.notes);
      const p = placeOf(e.place);
      if (p && !outline.sites.some((s) => s.place === e.place)) await linkPin(e.place, p.name, p.pinType, id);
      save();
    }
  }

  if (a.only.includes('storyboards')) {
    for (const s of outline.storyboards) {
      const existing = built.storyboards[s.key];
      let there = false;
      if (existing) {
        try {
          await dm.call('GET', `/api/storyboards/${existing}`);
          there = true;
        } catch {
          // Deleted since.
        }
      }
      if (there && !a.rebuild) {
        console.log(`  kept    storyboard ${s.title} (already made; --rebuild makes it again)`);
        continue;
      }
      if (there) await dm.call('DELETE', `/api/storyboards/${existing}`);
      const made = await dm.call<{ storyboard: { id: string } }>('POST', `${campaign}/storyboards`, { title: s.title, doc: buildStoryboard(s) });
      built.storyboards[s.key] = made.storyboard.id;
      console.log(`  made    storyboard ${s.title} (${s.stages.length} stages)`);
      save();
    }
  }

  save();
  console.log(`\nDone. What was made is in ${path.relative(process.cwd(), builtFile)}.`);
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
