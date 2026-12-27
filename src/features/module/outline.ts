/**
 * A module outline: what Claude reads out of an adventure module's PDF, and
 * everything the build (./build.ts, scripts/module/build.ts) needs to make it
 * in a campaign: journal entries, the region with its places, a map for each
 * dungeon and each fight, and a storyboard per chapter. Written as JSON, read
 * and approved by the DM before anything is made. Pure: `checkOutline` cleans
 * what was written and says what's wrong with it, without throwing.
 *
 * Everything is found by its `key` (kebab-case, unique in its list), so a
 * second build changes what the first made instead of adding it again.
 */
import { BATTLE_LAYOUTS } from '../maps/gen/battlemap';
import { BIOMES, type BiomeId } from '../maps/terrain/biomes';
import type { BattleLayout, BattleSize, LandShape, PinType } from '../maps/types';
import { parseScript } from '../storyboard/story';

export const JOURNAL_TYPES = ['NPC', 'Location', 'Faction', 'Document'] as const;
export type JournalType = (typeof JOURNAL_TYPES)[number];

export interface JournalDraft {
  key: string;
  name: string;
  type: JournalType;
  /** A line or two: who or what this is. */
  summary: string;
  playerText?: string;
  /** The DM's reading: motives, secrets, what they know, what's there. Plain text, blank lines between parts. */
  notes: string;
  /** NPCs only. */
  species?: string;
  /** Keys of other entries this one is tied to. */
  related: string[];
  /** The page of the module it's from, for checking against the book. */
  page?: number;
}

/** A creature in a room or a fight, by the name the module gives it. */
export interface FoeDraft {
  name: string;
  quantity: number;
  /** The bestiary's name for it, when the module's differs ("Sir Braford" is a "Knight"). */
  bestiary?: string;
}

export interface PlaceDraft {
  key: string;
  name: string;
  pinType: PinType;
  /** Where it stands on the module's region map: 0..1 across, 0..1 down. */
  at: [number, number];
  /** The journal entry (a Location) that describes it. */
  journal?: string;
}

export interface RegionDraft {
  name: string;
  /** Miles across the module's region map. */
  milesAcross: number;
  landShape: LandShape;
  /** 0..1 each, as the region generator takes them. */
  mountains: number;
  moisture: number;
  temperature: number;
  rivers: number;
  /** Biome keys ("forest", "swamp") the land may use; empty means any. */
  biomes: string[];
  places: PlaceDraft[];
}

export interface RoomDraft {
  /** The module's key for the room: "1", "A3". */
  id: string;
  name: string;
  /** Squares across and down on the module's map. */
  size: [number, number];
  /** Its top-left square on the module's map, when the map shows it. */
  at?: [number, number];
  shape: 'rect' | 'cave';
  /** Steps of 2.5 ft above (+) or below (-) the rest: -2..2. */
  level: number;
  foes: FoeDraft[];
}

export interface SiteDraft {
  key: string;
  name: string;
  /** The place on the region map it lies under. */
  place?: string;
  /** Feet a square on the module's map: 5 or 10. */
  squareFeet: 5 | 10;
  rooms: RoomDraft[];
  links: { from: string; to: string; width: 1 | 2 }[];
  /** The room the party comes in by. */
  entrance?: string;
}

export interface EncounterDraft {
  key: string;
  name: string;
  place?: string;
  /** A land biome's key: "forest", "hills". */
  biome: string;
  layout: BattleLayout;
  size: BattleSize;
  /** 0..1: how much stands on the field. */
  density: number;
  foes: FoeDraft[];
}

export interface StageDraft {
  name: string;
  /** The stage script, in the storyboard's own syntax (docs/storyboards-plan.md). */
  script: string;
}

export const WIDGET_DRAFT_KINDS = ['counter', 'clock', 'timer', 'note', 'checklist', 'stat'] as const;

export interface WidgetDraft {
  kind: (typeof WIDGET_DRAFT_KINDS)[number];
  /** Its name on the board: what a script's `{Alarm +1}` finds it by. */
  label: string;
  hidden: boolean;
  /** counter: its top; clock: its segments. */
  max?: number;
  /** timer */
  seconds?: number;
  /** note: what it says; stat: the line under the name. */
  text?: string;
  /** checklist */
  items?: string[];
  /** stat */
  stats?: { label: string; value: string }[];
}

export interface StoryboardDraft {
  key: string;
  title: string;
  /** Everyone who speaks or comes on stage, with a line on how they look (for drawing a portrait later). */
  cast: { name: string; look: string }[];
  stages: StageDraft[];
  widgets: WidgetDraft[];
}

export interface ModuleOutline {
  module: { slug: string; title: string; levels: string; summary: string };
  journal: JournalDraft[];
  region: RegionDraft | null;
  sites: SiteDraft[];
  encounters: EncounterDraft[];
  storyboards: StoryboardDraft[];
}

export const PIN_TYPES: PinType[] = ['village', 'town', 'city', 'castle', 'ruin', 'dungeon', 'cave', 'tower', 'shrine', 'camp', 'landmark', 'encounter'];
const LAND_SHAPES: LandShape[] = ['continent', 'island', 'archipelago', 'coast-north', 'coast-south', 'coast-east', 'coast-west', 'landlocked'];
const LAYOUTS = BATTLE_LAYOUTS.map((l) => l.value);

/** A land biome by its key, or undefined. */
export function biomeByKey(key: string): BiomeId | undefined {
  const found = Object.values(BIOMES).find((b) => b.key === key.trim().toLowerCase() && !b.water);
  return found?.id;
}

const obj = (x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const list = (x: unknown) => (Array.isArray(x) ? x : []);
const str = (x: unknown, max = 200) => (typeof x === 'string' ? x.trim().slice(0, max) : typeof x === 'number' ? String(x) : '');
const long = (x: unknown, max = 20_000) => (typeof x === 'string' ? x.replace(/\r\n/g, '\n').trim().slice(0, max) : '');
const num = (x: unknown, fallback: number, min: number, max: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : fallback);
const int = (x: unknown, fallback: number, min: number, max: number) => Math.round(num(x, fallback, min, max));
const pick = <T extends string>(x: unknown, from: readonly T[], fallback: T): T => (from.includes(x as T) ? (x as T) : fallback);
const pair = (x: unknown): [number, number] | undefined => (Array.isArray(x) && x.length === 2 && x.every((n) => typeof n === 'number' && Number.isFinite(n)) ? [x[0], x[1]] : undefined);

/** "The Sunless Citadel!" → "the-sunless-citadel". */
export function slugOf(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

export interface Checked {
  outline: ModuleOutline;
  /** What must be fixed before a build: the build refuses while there are any. */
  problems: string[];
  /** What the DM should know but can live with. */
  notes: string[];
}

/** The outline with every field in shape, and what's wrong with it. */
export function checkOutline(raw: unknown): Checked {
  const problems: string[] = [];
  const notes: string[] = [];
  const root = obj(raw);
  const m = obj(root.module);
  const title = str(m.title);
  if (!title) problems.push('module.title is missing');
  const module = { slug: slugOf(str(m.slug) || title) || 'module', title: title || 'Untitled module', levels: str(m.levels, 40), summary: long(m.summary, 4000) };

  /** Keys of a list, each once; a missing or repeated key is a problem. */
  const keyed = <T>(what: string, items: unknown[], make: (r: Record<string, unknown>, key: string) => T | null): T[] => {
    const seen = new Set<string>();
    const out: T[] = [];
    items.forEach((item, i) => {
      const r = obj(item);
      const key = slugOf(str(r.key) || str(r.name) || str(r.title));
      if (!key) return void problems.push(`${what} ${i + 1} has no key or name`);
      if (seen.has(key)) return void problems.push(`${what}: the key "${key}" is used twice`);
      seen.add(key);
      const made = make(r, key);
      if (made) out.push(made);
    });
    return out;
  };

  const foes = (x: unknown): FoeDraft[] =>
    list(x).flatMap((f): FoeDraft[] => {
      const r = obj(f);
      const name = str(r.name, 80);
      if (!name) return [];
      const bestiary = str(r.bestiary, 80);
      return [{ name, quantity: int(r.quantity, 1, 1, 40), ...(bestiary ? { bestiary } : {}) }];
    });

  const journal = keyed<JournalDraft>('journal', list(root.journal), (r, key) => {
    const name = str(r.name);
    if (!name) return (problems.push(`journal "${key}" has no name`), null);
    if (!JOURNAL_TYPES.includes(r.type as JournalType)) problems.push(`journal "${key}": type is one of ${JOURNAL_TYPES.join(', ')}`);
    const page = typeof r.page === 'number' ? Math.round(r.page) : undefined;
    const species = str(r.species, 40);
    return {
      key, name, type: pick(r.type, JOURNAL_TYPES, 'Document'), summary: long(r.summary, 1200), notes: long(r.notes), playerText: long(r.playerText),
      related: list(r.related).map((k) => slugOf(str(k))).filter(Boolean), ...(species ? { species } : {}), ...(page ? { page } : {}),
    };
  });
  const journalKeys = new Set(journal.map((j) => j.key));
  for (const j of journal) {
    for (const k of j.related) if (!journalKeys.has(k)) problems.push(`journal "${j.key}" is related to "${k}", which isn't an entry`);
    if (!j.summary) notes.push(`journal "${j.key}" has no summary`);
  }

  let region: RegionDraft | null = null;
  if (root.region) {
    const r = obj(root.region);
    const places = keyed<PlaceDraft>('region place', list(r.places), (p, key) => {
      const at = pair(p.at);
      if (!at) return (problems.push(`place "${key}" needs at: [across, down], each 0..1`), null);
      if (!PIN_TYPES.includes(p.pinType as PinType)) problems.push(`place "${key}": pinType is one of ${PIN_TYPES.join(', ')}`);
      const j = slugOf(str(p.journal));
      if (j && !journalKeys.has(j)) problems.push(`place "${key}" points at journal "${j}", which isn't an entry`);
      return { key, name: str(p.name) || key, pinType: pick(p.pinType, PIN_TYPES, 'landmark'), at: [num(at[0], 0.5, 0, 1), num(at[1], 0.5, 0, 1)], ...(j ? { journal: j } : {}) };
    });
    const biomes = list(r.biomes).map((b) => str(b).toLowerCase()).filter(Boolean);
    for (const b of biomes) if (biomeByKey(b) === undefined) problems.push(`region: "${b}" is not a land biome (${landBiomeKeys().join(', ')})`);
    if (!LAND_SHAPES.includes(r.landShape as LandShape)) notes.push(`region: landShape not given, using landlocked (${LAND_SHAPES.join(', ')})`);
    region = {
      name: str(r.name) || `${module.title} region`,
      milesAcross: num(r.milesAcross, 32, 4, 400),
      landShape: pick(r.landShape, LAND_SHAPES, 'landlocked'),
      mountains: num(r.mountains, 0.5, 0, 1),
      moisture: num(r.moisture, 0.5, 0, 1),
      temperature: num(r.temperature, 0.5, 0, 1),
      rivers: int(r.rivers, 3, 0, 12),
      biomes,
      places,
    };
    if (!places.length) notes.push('region has no places: it will be bare land');
  }
  const placeKeys = new Set(region?.places.map((p) => p.key) ?? []);
  const placeOf = (what: string, x: unknown): string | undefined => {
    const k = slugOf(str(x));
    if (!k) return undefined;
    if (!placeKeys.has(k)) problems.push(`${what} lies at place "${k}", which isn't on the region`);
    return k;
  };

  const sites = keyed<SiteDraft>('site', list(root.sites), (s, key) => {
    const seen = new Set<string>();
    const rooms = list(s.rooms).flatMap((item, i): RoomDraft[] => {
      const r = obj(item);
      const id = str(r.id, 20);
      if (!id) return (problems.push(`site "${key}": room ${i + 1} has no id`), []);
      if (seen.has(id)) return (problems.push(`site "${key}": room "${id}" is listed twice`), []);
      seen.add(id);
      const size = pair(r.size);
      if (!size) return (problems.push(`site "${key}" room "${id}" needs size: [squares across, squares down]`), []);
      const at = pair(r.at);
      return [{
        id, name: str(r.name, 80), size: [int(size[0], 4, 1, 60), int(size[1], 4, 1, 60)], ...(at ? { at: [Math.round(at[0]), Math.round(at[1])] as [number, number] } : {}),
        shape: pick(r.shape, ['rect', 'cave'] as const, 'rect'), level: int(r.level, 0, -2, 2), foes: foes(r.foes),
      }];
    });
    if (!rooms.length) return (problems.push(`site "${key}" has no rooms`), null);
    const links = list(s.links).flatMap((item) => {
      const l = Array.isArray(item) ? { from: item[0], to: item[1] } : obj(item);
      const from = str(l.from, 20);
      const to = str(l.to, 20);
      if (!seen.has(from) || !seen.has(to)) return (problems.push(`site "${key}": a link joins "${from}" and "${to}", and one of them isn't a room`), []);
      return from === to ? [] : [{ from, to, width: (obj(l).width === 2 ? 2 : 1) as 1 | 2 }];
    });
    const linked = new Set(links.flatMap((l) => [l.from, l.to]));
    const loose = rooms.filter((r) => rooms.length > 1 && !linked.has(r.id)).map((r) => r.id);
    if (loose.length) notes.push(`site "${key}": no way into room${loose.length > 1 ? 's' : ''} ${loose.join(', ')} (no link)`);
    const placed = rooms.filter((r) => r.at).length;
    if (placed && placed < rooms.length) notes.push(`site "${key}": ${rooms.length - placed} of ${rooms.length} rooms have no position, so the whole site is laid out automatically`);
    const entrance = str(s.entrance, 20);
    if (entrance && !seen.has(entrance)) problems.push(`site "${key}": the entrance "${entrance}" isn't a room`);
    const place = placeOf(`site "${key}"`, s.place);
    return { key, name: str(s.name) || key, squareFeet: s.squareFeet === 10 ? 10 : 5, rooms, links, ...(entrance ? { entrance } : {}), ...(place ? { place } : {}) };
  });

  const encounters = keyed<EncounterDraft>('encounter', list(root.encounters), (e, key) => {
    const biome = str(e.biome).toLowerCase() || 'grassland';
    if (biomeByKey(biome) === undefined) problems.push(`encounter "${key}": "${biome}" is not a land biome (${landBiomeKeys().join(', ')})`);
    if (!LAYOUTS.includes(e.layout as BattleLayout)) notes.push(`encounter "${key}": layout not given, using open ground (${LAYOUTS.join(', ')})`);
    const place = placeOf(`encounter "${key}"`, e.place);
    return {
      key, name: str(e.name) || key, biome, layout: pick(e.layout, LAYOUTS, 'open'), size: ([24, 32, 48].includes(e.size as number) ? e.size : 32) as BattleSize,
      density: num(e.density, 0.5, 0, 1), foes: foes(e.foes), ...(place ? { place } : {}),
    };
  });

  const storyboards = keyed<StoryboardDraft>('storyboard', list(root.storyboards), (s, key) => {
    const cast = list(s.cast).flatMap((c) => {
      const r = typeof c === 'string' ? { name: c } : obj(c);
      const name = str(r.name, 60);
      return name ? [{ name, look: str(r.look, 300) }] : [];
    });
    const widgets = list(s.widgets).flatMap((w): WidgetDraft[] => {
      const r = obj(w);
      const label = str(r.label, 60);
      if (!label || !WIDGET_DRAFT_KINDS.includes(r.kind as WidgetDraft['kind'])) return (problems.push(`storyboard "${key}": a widget needs a label and a kind (${WIDGET_DRAFT_KINDS.join(', ')})`), []);
      return [{
        kind: r.kind as WidgetDraft['kind'], label, hidden: r.hidden === true,
        ...(typeof r.max === 'number' ? { max: int(r.max, 6, 1, 9999) } : {}),
        ...(typeof r.seconds === 'number' ? { seconds: int(r.seconds, 300, 1, 86_400) } : {}),
        ...(r.text ? { text: long(r.text, 4000) } : {}),
        ...(Array.isArray(r.items) ? { items: r.items.map((i) => str(i)).filter(Boolean).slice(0, 40) } : {}),
        ...(Array.isArray(r.stats) ? { stats: r.stats.map((x) => ({ label: str(obj(x).label, 30), value: str(obj(x).value, 40) })).slice(0, 12) } : {}),
      }];
    });
    const labels = new Set(widgets.map((w) => w.label.toLowerCase()));
    const castLike = cast.map((c, i) => ({ id: `cast-${i + 1}`, name: c.name, portrait: null, expressions: {} }));
    const stages = list(s.stages).flatMap((item, i): StageDraft[] => {
      const r = obj(item);
      const script = long(r.script, 40_000);
      const name = str(r.name, 120) || `Stage ${i + 1}`;
      if (!script) return (problems.push(`storyboard "${key}": stage "${name}" has no script`), []);
      const parsed = parseScript(script, castLike);
      for (const e of parsed.errors) problems.push(`storyboard "${key}", stage "${name}", line ${e.line}: ${e.message}`);
      for (const b of parsed.beats) if (b.kind === 'effect' && !labels.has(b.effect.target.toLowerCase())) problems.push(`storyboard "${key}", stage "${name}", line ${b.line}: no widget called "${b.effect.target}"`);
      return [{ name, script }];
    });
    if (!stages.length) notes.push(`storyboard "${key}" has no stages: it will be a board of widgets only`);
    return { key, title: str(s.title) || key, cast, stages, widgets };
  });

  return { outline: { module, journal, region, sites, encounters, storyboards }, problems, notes };
}

function landBiomeKeys(): string[] {
  return Object.values(BIOMES).filter((b) => !b.water).map((b) => b.key);
}

/** Every creature the outline names, once each, by the name to look up in the bestiary. */
export function foesOf(outline: ModuleOutline): string[] {
  const names = new Set<string>();
  for (const f of [...outline.sites.flatMap((s) => s.rooms.flatMap((r) => r.foes)), ...outline.encounters.flatMap((e) => e.foes)]) names.add(f.bestiary ?? f.name);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** The outline as the DM reads it before approving: what will be made, in plain lines. */
export function describeOutline(outline: ModuleOutline): string {
  const lines: string[] = [`${outline.module.title}${outline.module.levels ? ` (levels ${outline.module.levels})` : ''}`];
  const byType = (t: JournalType) => outline.journal.filter((j) => j.type === t).map((j) => j.name);
  lines.push('', `Journal: ${outline.journal.length} entries`);
  for (const t of JOURNAL_TYPES) if (byType(t).length) lines.push(`  ${t}s (${byType(t).length}): ${byType(t).join(', ')}`);
  if (outline.region) {
    const r = outline.region;
    lines.push('', `Region: ${r.name}, ${r.milesAcross} miles across, ${r.landShape}`, `  Places (${r.places.length}): ${r.places.map((p) => `${p.name} [${p.pinType}]`).join(', ')}`);
  } else lines.push('', 'Region: none');
  lines.push('', `Dungeons and sites: ${outline.sites.length}`);
  for (const s of outline.sites) {
    const foes = s.rooms.reduce((n, r) => n + r.foes.reduce((k, f) => k + f.quantity, 0), 0);
    lines.push(`  ${s.name}: ${s.rooms.length} rooms, ${s.links.length} links, ${foes} creatures${s.rooms.every((r) => r.at) ? ', laid out as on the module\'s map' : ', laid out automatically'}`);
  }
  lines.push('', `Outdoor fights: ${outline.encounters.length}`);
  for (const e of outline.encounters) lines.push(`  ${e.name}: ${e.layout} on ${e.biome}, ${e.foes.map((f) => `${f.quantity} × ${f.name}`).join(', ') || 'no creatures'}`);
  lines.push('', `Storyboards: ${outline.storyboards.length}`);
  for (const s of outline.storyboards) lines.push(`  ${s.title}: ${s.stages.length} stages (${s.stages.map((x) => x.name).join(', ')}), ${s.cast.length} cast, ${s.widgets.length} widgets`);
  return lines.join('\n');
}
