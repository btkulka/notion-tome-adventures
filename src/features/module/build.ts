/**
 * From an approved module outline (./outline.ts) to what the Worker's routes
 * take: journal entries, the region with a pin at each of the module's places,
 * a dungeon map per site, a battle map per outdoor fight, a storyboard per
 * chapter. Pure and seeded from the module's slug and each thing's key, so the
 * same outline always builds the same maps; scripts/module/build.ts does the
 * sending.
 */
import { FEET_PER_CELL } from '../maps/constants';
import { startingTokens, type FoeLike, type NewToken } from '../maps/battle/tokens';
import { tacticalOf } from '../maps/battle/tactical';
import { generateBattlemap, type PropSpec } from '../maps/gen/battlemap';
import { generateDungeon, type DungeonGenParams, type GeneratedDungeon } from '../maps/gen/dungeon';
import { generateOverworld } from '../maps/gen/overworld';
import { layRoads } from '../maps/gen/roadNetwork';
import { isWater } from '../maps/terrain/biomes';
import { encodeTerrain } from '../maps/terrain/codec';
import type { BattleGenParams, BattleZones, MapObject, OverworldGenParams, StoredTerrain, TerrainGrid } from '../maps/types';
import { WIDGETS, type BoardEdge, type BoardNode, type WidgetKind } from '../storyboard/board';
import { cleanDoc, type StoryDoc } from '../storyboard/story';
import { biomeByKey, type EncounterDraft, type FoeDraft, type JournalDraft, type ModuleOutline, type RegionDraft, type SiteDraft, type StoryboardDraft, type WidgetDraft } from './outline';

/** An object as the map routes take it; `id` is set where something else must point at it. */
export type NewObject = Omit<MapObject, 'id' | 'mapId'> & { id?: string };

/** The body of POST /api/campaigns/:id/maps. */
export interface MapPayload {
  name: string;
  kind: 'overworld' | 'local';
  width: number;
  height: number;
  scale: number;
  seed: number;
  genParams: unknown;
  terrain: StoredTerrain;
  settings: { biomeEnvironments: Record<string, never>; encounters: typeof ENCOUNTER_RULES; battle?: { zones: BattleZones } };
  objects: NewObject[];
}

/** As the app's own new maps have them (maps/api.ts emptySettings; not imported: that file is the browser's client). */
const ENCOUNTER_RULES = { checkEveryHours: 4, chancePercent: 15, checkAtNight: true, difficulty: 'medium' as const, maxMonsters: 6 };
const settings = () => ({ biomeEnvironments: {}, encounters: { ...ENCOUNTER_RULES } });

/** A seed from words: FNV-1a, so a module's maps don't change between builds. */
export function seedOf(...parts: string[]): number {
  let h = 0x811c9dc5;
  for (const ch of parts.join('\u0000')) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// ── Journal ─────────────────────────────────────────────────────────────────

export interface JournalRow {
  key: string;
  name: string;
  type: JournalDraft['type'];
  summary: string;
  playerText?: string;
  notes: string;
  species?: string;
  hidden: true;
  related: string[];
}

/** The module's own entry, then everything it names. Each says where in the book it came from. */
export function journalRows(outline: ModuleOutline): JournalRow[] {
  const { module } = outline;
  const from = (page?: number) => `From ${module.title}${page ? `, p. ${page}` : ''}.`;
  const overview: JournalRow = {
    key: 'module', name: module.title, type: 'Document', hidden: true, related: [],
    summary: `Adventure module${module.levels ? ` for levels ${module.levels}` : ''}.`,
    notes: module.summary,
  };
  return [
    overview,
    ...outline.journal
      .filter((j) => j.key !== 'module')
      .map((j): JournalRow => ({
        key: j.key, name: j.name, type: j.type, summary: j.summary, playerText: j.playerText, hidden: true, related: j.related,
        notes: [j.notes, from(j.page)].filter(Boolean).join('\n\n'),
        ...(j.species ? { species: j.species } : {}),
      })),
  ];
}

// ── The region ──────────────────────────────────────────────────────────────

/** Cells a side: a quarter mile each where the region is small enough, coarser beyond 40 miles. */
const REGION_MIN = 64;
const REGION_MAX = 160;

export interface BuiltRegion {
  map: MapPayload;
  /** Each place's pin: its id (made here, so child maps can hang from it) and tile. */
  pins: Record<string, { id: string; x: number; y: number }>;
  notes: string[];
}

/** The nearest dry, free tile to (x, y), searching outward in rings. */
function landNear(terrain: TerrainGrid, x: number, y: number, taken: ReadonlySet<number>, avoid?: Uint8Array): [number, number] | null {
  const { width: W, height: H, biomes } = terrain;
  for (let r = 0; r < Math.max(W, H); r++) {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = x + dx;
        const ny = y + dy;
        // A tile in from the edge, so a pin's name and its roads have room.
        if (nx < 1 || ny < 1 || nx >= W - 1 || ny >= H - 1) continue;
        const i = ny * W + nx;
        if (isWater(biomes[i]) || taken.has(i) || avoid?.[i]) continue;
        const d = Math.hypot(dx, dy);
        if (d < bestD) {
          bestD = d;
          best = [nx, ny];
        }
      }
    }
    if (best) return best;
  }
  return null;
}

/**
 * The module's region: land grown from its climate, then the module's own
 * places pinned where its map has them (moved to the nearest dry ground) and
 * joined by roads. The land itself is Tome's, not a tracing of the module's map.
 */
export function buildRegion(region: RegionDraft, slug: string, newId: () => string, journal: Record<string, string> = {}): BuiltRegion {
  const side = Math.min(REGION_MAX, Math.max(REGION_MIN, Math.round(region.milesAcross / 0.25)));
  const biomes = region.biomes.map(biomeByKey).filter((b): b is NonNullable<typeof b> => b !== undefined);
  const params: OverworldGenParams = {
    seed: seedOf(slug, 'region'), width: side, height: side, landShape: region.landShape, mountains: region.mountains, moisture: region.moisture,
    temperature: region.temperature, settlements: 0, rivers: region.rivers, roads: false, cellMiles: region.milesAcross / side,
    ...(biomes.length ? { biomes } : {}),
  };
  const land = generateOverworld(params);
  const { terrain } = land;
  const riverTile = new Uint8Array(side * side);
  for (const river of land.rivers) for (const [x, y] of river) riverTile[y * side + x] = 1;

  const notes: string[] = [];
  const taken = new Set<number>();
  const pins: BuiltRegion['pins'] = {};
  const pinObjects: NewObject[] = [];
  for (const place of region.places) {
    const tx = Math.min(side - 1, Math.floor(place.at[0] * side));
    const ty = Math.min(side - 1, Math.floor(place.at[1] * side));
    const spot = landNear(terrain, tx, ty, taken, riverTile) ?? landNear(terrain, tx, ty, taken);
    if (!spot) {
      notes.push(`${place.name}: no dry ground to stand on, left off the region`);
      continue;
    }
    const moved = Math.hypot(spot[0] - tx, spot[1] - ty) * params.cellMiles!;
    if (moved >= 2) notes.push(`${place.name} moved ${moved.toFixed(1)} miles to reach dry ground`);
    taken.add(spot[1] * side + spot[0]);
    const id = newId();
    pins[place.key] = { id, x: spot[0], y: spot[1] };
    pinObjects.push({
      id, type: 'pin', x: spot[0], y: spot[1], z: 0, rot: 0, hidden: true,
      data: { pinType: place.pinType, name: place.name, journalEntryId: place.journal ? journal[place.journal] ?? null : null, notionLocationId: null, childMapId: null, autoReveal: true },
    });
  }
  const sites = region.places.flatMap((p) => (pins[p.key] ? [{ x: pins[p.key].x, y: pins[p.key].y, pinType: p.pinType }] : []));
  const roads = sites.length > 1 ? layRoads(terrain, sites, riverTile).roads : [];

  const objects: NewObject[] = [
    ...land.rivers.map((points, n): NewObject => ({ type: 'path', x: points[0][0], y: points[0][1], z: 0, rot: 0, hidden: false, data: { kind: 'river', points, name: land.riverNames[n] } })),
    ...land.labels.map((l): NewObject => ({ type: 'label', x: l.x, y: l.y, z: 0, rot: 0, hidden: false, data: { text: l.text, size: 1 } })),
    ...roads.map((points): NewObject => ({ type: 'path', x: points[0][0], y: points[0][1], z: 0, rot: 0, hidden: false, data: { kind: 'road', points } })),
    ...pinObjects,
  ];
  return {
    map: { name: region.name, kind: 'overworld', width: side, height: side, scale: params.cellMiles!, seed: params.seed, genParams: params, terrain: encodeTerrain(terrain), settings: settings(), objects },
    pins,
    notes,
  };
}

// ── Battle maps ─────────────────────────────────────────────────────────────

/** The bestiary's creature for a module's foe: its id, picture and size. Unknown creatures still get a token, without a stat block. */
export type FoeLookup = (foe: FoeDraft) => FoeLike;

export interface BuiltBattle {
  map: MapPayload;
  /** Creatures the outline asked for and how many found a square. */
  placed: number;
  wanted: number;
  notes: string[];
}

const propObjects = (props: PropSpec[]): NewObject[] => props.map((p) => ({ type: 'prop', x: p.x, y: p.y, z: 0, rot: p.rot, hidden: false, data: { model: p.model, scale: p.scale } }));
const count = (foes: FoeDraft[]) => foes.reduce((n, f) => n + f.quantity, 0);

/** Numbers the tokens of a kind across a whole map: three rooms of goblins are Goblin 1 to 9, not 1 to 3 three times. */
function renumber(tokens: NewToken[]): NewToken[] {
  const base = (name: string) => name.replace(/ \d+$/, '');
  const total = new Map<string, number>();
  for (const t of tokens) total.set(base(t.data.name), (total.get(base(t.data.name)) ?? 0) + 1);
  const next = new Map<string, number>();
  return tokens.map((t) => {
    const b = base(t.data.name);
    if ((total.get(b) ?? 0) < 2) return { ...t, data: { ...t.data, name: b } };
    const n = (next.get(b) ?? 0) + 1;
    next.set(b, n);
    return { ...t, data: { ...t.data, name: `${b} ${n}` } };
  });
}

/** What the dungeon generator takes: the module's squares turned into 5 ft cells. */
export function dungeonParams(site: SiteDraft, slug: string): DungeonGenParams {
  const k = site.squareFeet / FEET_PER_CELL;
  return {
    seed: seedOf(slug, 'site', site.key),
    layout: 'dungeon',
    rooms: site.rooms.map((r) => ({
      id: r.id, name: r.name || undefined, w: Math.min(40, r.size[0] * k), h: Math.min(40, r.size[1] * k),
      ...(r.at ? { at: [r.at[0] * k, r.at[1] * k] as [number, number] } : {}), shape: r.shape, level: r.level,
    })),
    links: site.links.map((l) => ({ from: l.from, to: l.to, width: (Math.min(2, l.width * k) as 1 | 2) })),
    ...(site.entrance ? { entrance: site.entrance } : {}),
  };
}

/** A dungeon: its rooms and corridors cut from the rock, and each room's creatures standing in it, hidden. */
export function buildSite(site: SiteDraft, slug: string, lookup: FoeLookup): BuiltBattle & { dungeon: GeneratedDungeon } {
  const params = dungeonParams(site, slug);
  const dungeon = generateDungeon(params);
  const tactical = tacticalOf(dungeon.terrain, dungeon.props);
  const tokens: NewToken[] = [];
  const notes = [...dungeon.warnings];
  for (const room of site.rooms) {
    if (!room.foes.length) continue;
    const cells = dungeon.rooms.find((r) => r.id === room.id)?.cells ?? [];
    if (!cells.length) {
      notes.push(`Room ${room.id}: not on the map, so its creatures aren't either`);
      continue;
    }
    // From the room's far end, so they don't stand in the doorway.
    const far = [...cells].reverse();
    const before = tokens.length;
    tokens.push(...startingTokens(tactical, { party: [], foes: far }, [], room.foes.map(lookup), tokens as unknown as MapObject[]));
    const short = count(room.foes) - (tokens.length - before);
    if (short > 0) notes.push(`Room ${room.id}: ${short} creature${short > 1 ? 's' : ''} found no square`);
  }
  const wanted = site.rooms.reduce((n, r) => n + count(r.foes), 0);
  return {
    dungeon,
    map: {
      name: site.name, kind: 'local', width: dungeon.width, height: dungeon.height, scale: FEET_PER_CELL, seed: params.seed, genParams: params,
      terrain: encodeTerrain(dungeon.terrain), settings: { ...settings(), battle: { zones: dungeon.zones } }, objects: [...propObjects(dungeon.props), ...renumber(tokens)],
    },
    placed: tokens.length,
    wanted,
    notes,
  };
}

/** An outdoor fight: a field of the module's ground with the foes in their starting ground, hidden. */
export function buildEncounter(enc: EncounterDraft, slug: string, lookup: FoeLookup): BuiltBattle {
  const params: BattleGenParams = { seed: seedOf(slug, 'encounter', enc.key), size: enc.size, biome: biomeByKey(enc.biome) ?? 4, layout: enc.layout, density: enc.density };
  const battle = generateBattlemap(params);
  const tokens = startingTokens(tacticalOf(battle.terrain, battle.props), battle.zones, [], enc.foes.map(lookup));
  const wanted = count(enc.foes);
  return {
    map: {
      name: enc.name, kind: 'local', width: battle.terrain.width, height: battle.terrain.height, scale: FEET_PER_CELL, seed: params.seed, genParams: params,
      terrain: encodeTerrain(battle.terrain), settings: { ...settings(), battle: { zones: battle.zones } }, objects: [...propObjects(battle.props), ...renumber(tokens)],
    },
    placed: tokens.length,
    wanted,
    notes: tokens.length < wanted ? [`${wanted - tokens.length} creatures found no square`] : [],
  };
}

// ── Storyboards ─────────────────────────────────────────────────────────────

const GAP = 40;

function widgetData(w: WidgetDraft): { kind: WidgetKind; data: Record<string, unknown> } {
  switch (w.kind) {
    case 'counter': {
      const max = w.max ?? 10;
      return { kind: 'counter', data: { label: w.label, value: 0, min: 0, max, style: max <= 8 ? 'pips' : 'number' } };
    }
    case 'clock':
      return { kind: 'clock', data: { label: w.label, segments: w.max ?? 6, filled: 0 } };
    case 'timer':
      return { kind: 'timer', data: { label: w.label, seconds: w.seconds ?? 300 } };
    case 'note':
      return { kind: 'note', data: { title: w.label, text: w.text ?? '' } };
    case 'checklist':
      return { kind: 'checklist', data: { title: w.label, items: (w.items ?? []).map((text, i) => ({ id: `item-${i + 1}`, text, done: false })) } };
    case 'stat':
      return { kind: 'stat', data: { name: w.label, subtitle: w.text ?? '', stats: w.stats ?? [] } };
  }
}

/**
 * A chapter's board: its stages in a row, joined in order, the party over them
 * and the chapter's widgets under. The cast have no portraits yet (those are
 * drawn or picked in the editor); how each looks is kept as a DM note beside them.
 */
export function buildStoryboard(draft: StoryboardDraft): StoryDoc {
  const nodes: BoardNode[] = [];
  const edges: BoardEdge[] = [];
  const add = (id: string, kind: WidgetKind, x: number, y: number, data: Record<string, unknown>, hidden = false) => {
    nodes.push({ id, kind, x, y, w: WIDGETS[kind].w, h: WIDGETS[kind].h, hidden, data });
    return WIDGETS[kind].w;
  };
  add('title', 'text', 0, -220, { text: draft.title, size: 'xl' });
  add('party', 'party', 0, -140, { label: 'The party' });
  const stages = draft.stages.map((s, i) => ({ id: `stage-${i + 1}`, name: s.name, backdrop: null, script: s.script }));
  stages.forEach((s, i) => {
    add(`at-${s.id}`, 'stage', i * (WIDGETS.stage.w + 2 * GAP), 0, { stageId: s.id });
    if (i > 0) edges.push({ id: `edge-${i}`, from: `at-${stages[i - 1].id}`, to: `at-${s.id}`, label: '', hidden: true });
  });
  let x = 0;
  draft.widgets.forEach((w, i) => {
    const { kind, data } = widgetData(w);
    x += add(`widget-${i + 1}`, kind, x, WIDGETS.stage.h + 2 * GAP, data, w.hidden) + GAP;
  });
  const looks = draft.cast.filter((c) => c.look).map((c) => `${c.name}: ${c.look}`);
  if (looks.length) add('looks', 'note', 0, WIDGETS.stage.h + 2 * GAP + 260, { title: 'How the cast look (for portraits)', text: looks.join('\n'), color: 'azure' }, true);
  return cleanDoc({
    cast: draft.cast.map((c, i) => ({ id: `cast-${i + 1}`, name: c.name, portrait: null, expressions: {} })),
    stages,
    nodes,
    edges,
  });
}
