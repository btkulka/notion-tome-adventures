/**
 * Which library props suit a scene, and how they're described to the model.
 */
import type { LibraryModel } from '../render/library';
import type { Role } from './types';

/** Too big, or the wrong sort of thing, to scatter on a field: bridges, doors, whole buildings. */
const NOT_SCATTER = /\b(bridge|ship|stairs|staircase|door|tower|house|tavern|shop|windmill|wall|gate|dock|boat|raft|portcullis|ladder|trapdoor|fireplace|chandelier|mausoleum)\b/i;

/** What each part of a fight can be dressed with, most wanted first. */
const SUITS: Record<Role, string[]> = {
  'party camp': ['camp', 'container', 'light', 'furniture'],
  approach: ['remains', 'nature', 'hazard', 'camp'],
  flank: ['nature', 'structure', 'remains', 'camp'],
  'foe ground': ['remains', 'hazard', 'camp', 'structure', 'nature'],
  request: ['structure', 'camp', 'remains', 'nature', 'hazard', 'container', 'furniture', 'light', 'decor'],
};

const MAX_FOOTPRINT = 3;
const MAX_LINES = 36;

/** The props that can stand on a battle map's open ground at all. */
export function scatterable(library: LibraryModel[]): LibraryModel[] {
  return library.filter(
    (m) =>
      m.kind === 'prop' &&
      m.where !== 'in' &&
      !NOT_SCATTER.test(m.name) &&
      Math.max(...(m.footprint ?? [1, 1])) <= MAX_FOOTPRINT
  );
}

/** The shortlist for a scene's role, with how many of each have already gone down so nothing is overused. */
export function shortlist(library: LibraryModel[], role: Role, used: ReadonlyMap<string, number>): LibraryModel[] {
  const suits = SUITS[role];
  return scatterable(library)
    .filter((m) => suits.includes(m.cat ?? 'decor') && (used.get(m.id) ?? 0) < 4)
    .sort((a, b) => suits.indexOf(a.cat ?? 'decor') - suits.indexOf(b.cat ?? 'decor') || (b.credit.license === 'CC0' ? 1 : 0) - (a.credit.license === 'CC0' ? 1 : 0))
    .slice(0, MAX_LINES);
}

/** Furniture for inside buildings, one of each kind, homely first: what a request that builds gets on its menu. */
export function furnishings(library: LibraryModel[], used: ReadonlyMap<string, number>): LibraryModel[] {
  const order = ['home', 'furniture', 'tavern', 'dungeon'];
  const seen = new Map<string, number>();
  const rank = (m: LibraryModel) => (order.includes(m.group ?? '') ? order.indexOf(m.group ?? '') : order.length);
  return library
    .filter((m) => m.kind === 'prop' && m.where === 'in' && !m.part && (used.get(m.id) ?? 0) < 4 && Math.max(...(m.footprint ?? [1, 1])) <= 3)
    .filter((m) => ['furniture', 'container', 'light', 'decor'].includes(m.cat ?? 'decor') && !/cardboard|cactus|computer|television|laptop/i.test(m.name))
    .sort((a, b) => rank(a) - rank(b))
    .filter((m) => {
      // At most two of each kind of thing (the name's first word): the menu is for choosing kinds, not variants.
      const key = m.name.split(' ')[0];
      const n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      return n < 2;
    })
    .slice(0, 40);
}

const feet = (cells: number) => Math.round(cells * 5);

/** One line of the model's menu: id, name, kind, footprint, height. */
export function describe(m: LibraryModel): string {
  const [w, d] = m.footprint ?? [1, 1];
  const solid = m.solid ? ', blocks the squares' : '';
  return `${m.id} | ${m.name} | ${m.cat ?? 'decor'} | ${w}x${d} squares, ${feet(m.size[1])} ft high${solid}`;
}
