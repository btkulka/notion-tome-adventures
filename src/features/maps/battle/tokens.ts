/**
 * Tokens on a battle map: the party's heroes and the foes they face, each on
 * whole squares (a Large creature takes 2 × 2 from its top-left square). Pure,
 * so the table, the generator and the Worker's checks agree on what fits where.
 */
import type { MapObject, TokenData, TokenObject } from '../types';
import type { Tactical } from './tactical';

/** Squares a side a creature of this size takes. */
export function sizeCells(size: string | null | undefined): number {
  const s = (size ?? '').toLowerCase();
  if (s.startsWith('garg')) return 4;
  if (s.startsWith('huge')) return 3;
  if (s.startsWith('large')) return 2;
  return 1;
}

/** Whether a creature `cells` squares a side fits with its top-left square at (x, y): on the map, on ground it can stand on, clear of others. */
export function fits(t: Tactical, x: number, y: number, cells: number, taken: ReadonlySet<number> = new Set()): boolean {
  for (let dy = 0; dy < cells; dy++) {
    for (let dx = 0; dx < cells; dx++) {
      const cx = x + dx;
      const cy = y + dy;
      if (cx < 0 || cy < 0 || cx >= t.width || cy >= t.height) return false;
      const i = cy * t.width + cx;
      if (t.blocked[i] || taken.has(i)) return false;
    }
  }
  return true;
}

/** Squares a token covers. */
export function tokenCells(t: { width: number }, token: Pick<TokenObject, 'x' | 'y' | 'data'>): number[] {
  const cells = Math.max(1, token.data.cells ?? 1);
  const out: number[] = [];
  for (let dy = 0; dy < cells; dy++) for (let dx = 0; dx < cells; dx++) out.push((Math.floor(token.y) + dy) * t.width + Math.floor(token.x) + dx);
  return out;
}

/** Squares the tokens already on the map cover, all but one of them. */
export function takenBy(t: { width: number }, objects: MapObject[], except?: string): Set<number> {
  const out = new Set<number>();
  for (const o of objects) if (o.type === 'token' && o.id !== except) for (const c of tokenCells(t, o)) out.add(c);
  return out;
}

/** A hero for a token. */
export interface HeroLike {
  id: string;
  name: string;
  portraitUrl: string | null;
}

/** A foe for a token, as the encounter generator rolls it. */
export interface FoeLike {
  id: string | null;
  name: string;
  quantity: number;
  imageUrl: string | null;
  size: string | null;
}

export type NewToken = Omit<TokenObject, 'id' | 'mapId'>;

/** A new token at the first spot in `cells` where it fits. Null when none do. */
function placeIn(t: Tactical, cells: number[], data: TokenData, taken: Set<number>, hidden: boolean): NewToken | null {
  const size = data.cells ?? 1;
  for (const c of cells) {
    const x = c % t.width;
    const y = (c - x) / t.width;
    if (!fits(t, x, y, size, taken)) continue;
    for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) taken.add((y + dy) * t.width + x + dx);
    return { type: 'token', x, y, z: 0, rot: 0, hidden, data };
  }
  return null;
}

/** The order to try a zone's squares in: its own first, then outward over the whole map (a crowded zone spills over). */
function spill(t: Tactical, zone: number[]): number[] {
  if (!zone.length) return Array.from({ length: t.width * t.height }, (_, i) => i);
  const [ax, ay] = [zone[0] % t.width, Math.floor(zone[0] / t.width)];
  const rest = Array.from({ length: t.width * t.height }, (_, i) => i)
    .filter((i) => !zone.includes(i))
    .sort((a, b) => Math.hypot((a % t.width) - ax, Math.floor(a / t.width) - ay) - Math.hypot((b % t.width) - ax, Math.floor(b / t.width) - ay));
  return [...zone, ...rest];
}

export function heroToken(hero: HeroLike): TokenData {
  return { name: hero.name, notionCreatureId: null, characterId: hero.id, size: 'Medium', imageUrl: hero.portraitUrl, side: 'party', cells: 1 };
}

/** One token per creature; several of a kind are numbered. */
export function foeTokens(foe: FoeLike): TokenData[] {
  const n = Math.max(1, foe.quantity);
  return Array.from({ length: n }, (_, k) => ({
    name: n > 1 ? `${foe.name} ${k + 1}` : foe.name,
    notionCreatureId: foe.id,
    characterId: null,
    size: foe.size ?? 'Medium',
    imageUrl: foe.imageUrl,
    side: 'foe' as const,
    cells: sizeCells(foe.size),
  }));
}

/**
 * The party in their starting ground and the foes in theirs. Foes start
 * hidden, so the DM shows them when the party sees them.
 */
export function startingTokens(t: Tactical, zones: { party: number[]; foes: number[] }, heroes: HeroLike[], foes: FoeLike[], existing: MapObject[] = []): NewToken[] {
  const taken = takenBy(t, existing);
  const out: NewToken[] = [];
  const partyOrder = spill(t, zones.party);
  const foeOrder = spill(t, zones.foes);
  // The biggest go down first, while there's room.
  for (const hero of heroes) {
    const token = placeIn(t, partyOrder, heroToken(hero), taken, false);
    if (token) out.push(token);
  }
  const all = foes.flatMap(foeTokens).sort((a, b) => (b.cells ?? 1) - (a.cells ?? 1));
  for (const data of all) {
    const token = placeIn(t, foeOrder, data, taken, true);
    if (token) out.push(token);
  }
  return out;
}

/** Who may move a token: the DM any, a player only the hero they play. */
export function canMoveToken(role: 'dm' | 'player', playing: string | null | undefined, token: Pick<TokenObject, 'data'>): boolean {
  return role === 'dm' || (!!playing && token.data.characterId === playing);
}

/**
 * Foes of one kind placed as near `anchor` (a square) as they fit, numbered on
 * from any of the kind already on the map. Hidden, like every new foe.
 */
export function placeFoesAt(t: Tactical, anchor: number, foe: FoeLike, existing: MapObject[]): NewToken[] {
  const already = existing.filter((o) => o.type === 'token' && o.data.notionCreatureId === foe.id && foe.id !== null).length;
  return startingTokens(t, { party: [], foes: [anchor] }, [], [foe], existing).map((token, k) => ({
    ...token,
    data: { ...token.data, name: already || foe.quantity > 1 ? `${foe.name} ${already + k + 1}` : foe.name },
  }));
}
