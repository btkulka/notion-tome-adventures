/**
 * What the model is told about one scene: the rules, a picture of the ground, the menu of props, and
 * what the scenes before it ended up looking like.
 */
import { BIOMES, type BiomeId } from '../terrain/biomes';
import { CELL, type Board } from './board';
import { describe, furnishings } from './catalog';
import type { LibraryModel } from '../render/library';
import type { Example, Scene } from './types';

export const SYSTEM = `You are the set dresser for a Dungeons & Dragons battle map. Squares are 5 ft. You dress one scene of the map at a time, in the order a fight moves through it, with tools that place props from a library. Make each scene tell a small story and give the fight something to use: cover to dive behind, a feature to fight over, a reason the ground looks the way it does.

How to work:
- Read the ground and the menu, decide two or three clusters with a reason (a camp round a fire, a wrecked cart and its spilled load, a shrine with offerings), then place them. Prefer place_cluster, place_line and scatter to many single place_prop calls, and call several tools in one turn.
- Coordinates are scene-local: x right from 0, y down from 0. A prop's (x, y) is the top-left square of its footprint; turns are quarter turns and swap width and depth.
- Keep the route (r) and the starting zones (z, Z) clear, and leave lanes at least two squares wide between clusters.
- Vary the props; use search_library when the menu lacks what the story needs.
- Aim for about the number of props asked for.
- Call check_route, fix anything it reports, then finish with one sentence describing the scene.
- Buildings: build_structure lays the floor and outer walls with doors and windows, add_wall splits it into rooms with doorways, then furnish each room for its purpose with the indoor furniture: a bedroom gets beds, a chest or wardrobe, a rug; a kitchen or hall a table and chairs or benches, cabinets, barrels; a study bookcases and a desk. Two to five pieces a room, against the walls, leaving a way from door to door. Camp gear (campfires, tents, carts, wagons) stays outside. Face doors toward a road or path.
- When the DM asks for something, do exactly that first. Only take away props that were already on the map (o) with remove_props when the DM asks for it.`;

const GLYPH: Record<number, string> = {
  [CELL.free]: '.',
  [CELL.rough]: ',',
  [CELL.blocked]: '#',
  [CELL.party]: 'z',
  [CELL.foes]: 'Z',
  [CELL.token]: 't',
  [CELL.route]: 'r',
  [CELL.prop]: 'o',
  [CELL.dressed]: 'O',
};

/** The scene's ground as text, one character a square, with rulers in scene-local squares; a window of it when given. */
export function picture(board: Board, scene: Scene, win?: { x: number; y: number; w: number; h: number }): string {
  const { x, y, w, h } = win ?? { x: 0, y: 0, w: scene.x1 - scene.x0, h: scene.y1 - scene.y0 };
  const ruler = Array.from({ length: w }, (_, i) => (x + i) % 10).join('');
  const rows: string[] = [`    ${ruler}`];
  for (let ly = y; ly < y + h; ly++) {
    let row = '';
    for (let lx = x; lx < x + w; lx++) {
      const c = board.at(scene.x0 + lx, scene.y0 + ly);
      row += c === CELL.free && board.isIndoor(scene.x0 + lx, scene.y0 + ly) ? '_' : GLYPH[c] ?? '#';
    }
    rows.push(`${String(ly).padStart(3)} ${row}`);
  }
  return rows.join('\n');
}

export function brief(board: Board, scene: Scene, menu: LibraryModel[], story: string[], request?: string, examples: Example[] = []): string {
  const { input } = board;
  const biome = BIOMES[input.biome as BiomeId]?.name ?? 'open country';
  const w = scene.x1 - scene.x0;
  const h = scene.y1 - scene.y0;
  return [
    `Map: a ${input.layout} battle map on ${biome} ground, ${board.width * 5} ft across.`,
    request ? `The whole map, ${w} by ${h} squares. Place what the request needs, up to about ${scene.budget} props.` : `Scene: ${scene.name} (${scene.role}), ${w} by ${h} squares. Place about ${scene.budget} props.`,
    ...(request ? [`The DM asks: "${request}"`, 'Do what they ask, in this one pass over the whole map.'] : [story.length ? `So far: ${story.join(' ')}` : 'This is the first scene.']),
    '',
    'Ground (. open, , rough but open, _ floor inside a building, # blocked or water, z party start, Z foe start, t token, r the route, o existing prop, O dressing already placed):',
    picture(board, scene),
    '',
    'Menu (id | name | kind | footprint, height), more with search_library:',
    ...menu.map(describe),
    ...(request
      ? ['', 'Indoor furniture, for floor squares (_) only, more with search_library indoor: true:', ...furnishings(input.library, new Map()).map(describe)]
      : []),
    ...(examples.length
      ? ['', 'Scenes like this the DM liked before (for their feel, not their coordinates):', ...examples.map((e) => `- ${e.story}\n  ${e.calls.join('\n  ')}`)]
      : []),
  ].join('\n');
}
