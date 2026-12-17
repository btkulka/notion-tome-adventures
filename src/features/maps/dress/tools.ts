/**
 * The dresser's tools, in the shape the Anthropic API and MCP both take: a model dressing a scene
 * calls these to look at the ground, search the library and place props singly, in clusters, in lines
 * or scattered, take them back, and check that the fight can still cross the field. Every tool checks
 * what it does against the board, so a model can't put anything where it can't stand.
 *
 * Coordinates are scene-local: x counts right and y down from the scene's top-left square.
 */
import { mulberry32 } from '@btkulka/map-engine/core';
import type { PropObject } from '../types';
import type { LibraryModel } from '../render/library';
import { footprintOf, type Board } from './board';
import { picture } from './brief';
import { describe, scatterable } from './catalog';
import { placeOne } from './place';
import { SIDE_INDEX, structurePieces, wallPieces, type Material, type Opening, type Side } from './build';
import type { Call, Scene, ToolDef } from './types';

type Prop = Omit<PropObject, 'id'>;

interface Placed {
  prop: Prop;
  model: LibraryModel;
  /** Map cells: top-left and size of the footprint. */
  x: number;
  y: number;
  fw: number;
  fd: number;
  /** A building piece (floor, wall, door, window): doesn't count against the scene's props. */
  piece?: boolean;
}

const MAX_USES = 4;

const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.round(Number(v)) : fallback);
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);

export const TOOL_DEFS: ToolDef[] = [
  {
    name: 'look',
    description: 'Show the ground as text, one character per square: . open, "," rough but open, _ floor inside a building, # blocked or water, z party start, Z foe start, t token, r the route, o existing prop, O dressing placed so far. Whole scene by default, or a window of it.',
    input_schema: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } } },
  },
  {
    name: 'search_library',
    description: 'Search the prop library for something not on the menu. Filters by words in the name and/or kind (camp, structure, container, furniture, light, hazard, nature, remains, decor). Outdoor-capable props only unless indoor is true.',
    input_schema: { type: 'object', properties: { query: { type: 'string' }, kind: { type: 'string' }, indoor: { type: 'boolean' } } },
  },
  {
    name: 'place_prop',
    description: 'Place one prop with its footprint\'s top-left square at (x, y). turns is quarter turns (0-3); a turn swaps width and depth. If it does not fit, the reply says why and names the nearest open spot.',
    input_schema: { type: 'object', properties: { id: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, turns: { type: 'number' } }, required: ['id', 'x', 'y'] },
  },
  {
    name: 'place_cluster',
    description: 'Place a group round a point: count props drawn in turn from ids, packed within radius squares of (x, y), nearest first. For a camp round a fire, a wrecked wagon with its load, a pile of bones. Squares that do not fit are skipped.',
    input_schema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } }, x: { type: 'number' }, y: { type: 'number' }, radius: { type: 'number' }, count: { type: 'number' } }, required: ['ids', 'x', 'y', 'count'] },
  },
  {
    name: 'place_line',
    description: 'Place props of one kind along a line from (x0, y0) to (x1, y1), a fence, a barricade, a row of pillars or gravestones. gap is squares between them (default the prop\'s own width). Squares that do not fit are skipped.',
    input_schema: { type: 'object', properties: { id: { type: 'string' }, x0: { type: 'number' }, y0: { type: 'number' }, x1: { type: 'number' }, y1: { type: 'number' }, gap: { type: 'number' }, turns: { type: 'number' } }, required: ['id', 'x0', 'y0', 'x1', 'y1'] },
  },
  {
    name: 'scatter',
    description: 'Scatter count props, drawn from ids, at random open squares inside a rectangle (x, y, w, h), at least min_gap squares apart. For loose debris, rubble, stray stones.',
    input_schema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, count: { type: 'number' }, min_gap: { type: 'number' } }, required: ['ids', 'x', 'y', 'w', 'h', 'count'] },
  },
  {
    name: 'remove_at',
    description: 'Take back a prop you placed in this scene that covers square (x, y).',
    input_schema: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] },
  },
  {
    name: 'build_structure',
    description: 'Build a cabin, house, shop or any building: floorboards on every square of a w by h rectangle at (x, y), and walls all round its outside edges. openings sets doors, doorways and windows into those walls: side is n, e, s or w, at counts squares along that side from its west or north end (0 = the first), kind is door (shuts), doorway (always open) or window. Floor squares show as _ in look. Rooms go in with add_wall; furnish with indoor props (search_library with indoor: true), which may only stand on floor squares. material: wood or stone.',
    input_schema: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' }, material: { type: 'string', enum: ['wood', 'stone'] }, openings: { type: 'array', items: { type: 'object', properties: { side: { type: 'string', enum: ['n', 'e', 's', 'w'] }, at: { type: 'number' }, kind: { type: 'string', enum: ['door', 'doorway', 'window'] } }, required: ['side', 'at'] } } }, required: ['x', 'y', 'w', 'h'] },
  },
  {
    name: 'add_wall',
    description: 'Put an interior wall inside a building to make rooms, along a grid line between squares: from corner (x0, y0) to corner (x1, y1), vertical when x0 = x1 (it runs between columns x0-1 and x0), horizontal when y0 = y1 (between rows y0-1 and y0). doorways: offsets along the wall (0 = first square) left open so the rooms connect.',
    input_schema: { type: 'object', properties: { x0: { type: 'number' }, y0: { type: 'number' }, x1: { type: 'number' }, y1: { type: 'number' }, doorways: { type: 'array', items: { type: 'number' } }, material: { type: 'string', enum: ['wood', 'stone'] } }, required: ['x0', 'y0', 'x1', 'y1'] },
  },
  {
    name: 'remove_props',
    description: 'Take away props that were already on the map (o) inside a rectangle (x, y, w, h): trees, rocks, earlier dressing. Only when the DM asks for it.',
    input_schema: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } }, required: ['x', 'y', 'w', 'h'] },
  },
  {
    name: 'check_route',
    description: 'Check the fight can still cross from the party\'s start to the foes\' with everything solid you have placed. Always call this before finish.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'finish',
    description: 'Finish this scene. story is one sentence on what it looks like now; it is handed to whoever dresses the next scene.',
    input_schema: { type: 'object', properties: { story: { type: 'string' } }, required: ['story'] },
  },
];

export class SceneTools {
  done = false;
  story = '';
  rejected = 0;
  readonly placed: Placed[] = [];
  /** Every call made, in order, for the training record. */
  readonly log: Call[] = [];
  private readonly rnd: () => number;
  private readonly byId: Map<string, LibraryModel>;
  private readonly allowed: Set<string>;
  private readonly cap: number;

  constructor(
    readonly board: Board,
    readonly scene: Scene,
    readonly library: LibraryModel[],
    readonly used: Map<string, number>,
    seed: number,
    /** Existing props taken away, shared across scenes. */
    readonly removed: Set<string> = new Set()
  ) {
    this.rnd = mulberry32(seed >>> 0);
    this.byId = new Map(library.map((m) => [m.id, m]));
    // Outdoor props anywhere, indoor ones (furniture, kitchenware) on floor squares; building pieces only through the build tools.
    this.allowed = new Set([...scatterable(library), ...library.filter((m) => m.kind === 'prop' && m.where === 'in' && !m.part && Math.max(...(m.footprint ?? [1, 1])) <= 3)].map((m) => m.id));
    this.cap = Math.ceil(scene.budget * 1.5);
  }

  definitions(): ToolDef[] {
    return TOOL_DEFS;
  }

  private get width() {
    return this.scene.x1 - this.scene.x0;
  }
  private get height() {
    return this.scene.y1 - this.scene.y0;
  }

  /** Tries to place; returns undefined on success, or why not. */
  private put(id: string, x: number, y: number, turns: number): string | undefined {
    if (this.props() >= this.cap) return `the scene already has ${this.props()} props, the most it should get`;
    if (!this.allowed.has(id)) return `${id} isn't a prop that can be placed (use search_library; buildings go up with build_structure)`;
    if ((this.used.get(id) ?? 0) >= MAX_USES) return `${id} has been used ${MAX_USES} times already; vary the set`;
    const model = this.byId.get(id)!;
    if (model.cat === 'camp' && !/brazier|lantern|banner/i.test(model.name)) {
      const [fw1, fd1] = footprintOf(model, ((turns % 4) + 4) % 4);
      for (let cy = 0; cy < fd1; cy++) for (let cx = 0; cx < fw1; cx++) if (this.board.isIndoor(this.scene.x0 + x + cx, this.scene.y0 + y + cy)) return `${model.name} belongs outdoors, not on a building's floor`;
    }
    if (model.where === 'in') {
      const [fw0, fd0] = footprintOf(model, ((turns % 4) + 4) % 4);
      for (let cy = 0; cy < fd0; cy++) for (let cx = 0; cx < fw0; cx++) if (!this.board.isIndoor(this.scene.x0 + x + cx, this.scene.y0 + y + cy)) return `${id} is indoor furniture: it can only stand on floor squares (_) inside a building`;
    }
    const result = placeOne(this.board, this.scene, model, { id, x, y, turns }, this.board.input.mapId);
    if ('why' in result) {
      this.rejected++;
      return result.why;
    }
    const t = ((turns % 4) + 4) % 4;
    const [fw, fd] = footprintOf(model, t);
    this.placed.push({ prop: result.prop, model, x: this.scene.x0 + x, y: this.scene.y0 + y, fw, fd });
    this.used.set(id, (this.used.get(id) ?? 0) + 1);
    return undefined;
  }

  /** The nearest spot (scene-local) where a prop would fit, searching outwards from (x, y). */
  private nearest(id: string, x: number, y: number, turns: number): [number, number] | undefined {
    const model = this.byId.get(id);
    if (!model) return undefined;
    const [fw, fd] = footprintOf(model, ((turns % 4) + 4) % 4);
    for (let r = 0; r <= 6; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const cx = x + dx;
          const cy = y + dy;
          if (cx < 0 || cy < 0 || cx + fw > this.width || cy + fd > this.height) continue;
          if (this.board.isOpen(this.scene.x0 + cx, this.scene.y0 + cy, fw, fd)) return [cx, cy];
        }
      }
    }
    return undefined;
  }

  /** Props placed, building pieces not counted. */
  private props(): number {
    return this.placed.filter((p) => !p.piece).length;
  }

  private status(): string {
    return `${this.props()} props placed (aim for about ${this.scene.budget}).`;
  }

  /** Puts building pieces down: floors make squares indoor, walls go on the board's edges. */
  private build(pieces: { prop: Prop; x: number; y: number; side?: Side; kind: string }[]) {
    for (const p of pieces) {
      const model = this.byId.get(String(p.prop.data.model).slice(4))!;
      if (p.kind === 'floor') this.board.addFloor(p.x, p.y);
      else if (p.side && (p.kind === 'wall' || p.kind === 'window' || p.kind === 'door')) this.board.addWall(p.x, p.y, SIDE_INDEX[p.side]);
      this.placed.push({ prop: p.prop, model, x: p.x, y: p.y, fw: 1, fd: 1, piece: true });
    }
  }

  /** Runs a tool; the text goes back to the model, `error` marks a call that did nothing. */
  run(name: string, input: Record<string, unknown> = {}): { text: string; error?: boolean } {
    const r = this.call(name, input);
    this.log.push({ name, input, result: r.text.slice(0, 600), ...(r.error ? { error: true } : {}) });
    return r;
  }

  private call(name: string, input: Record<string, unknown>): { text: string; error?: boolean } {
    try {
      switch (name) {
        case 'look': {
          const x = num(input.x, 0);
          const y = num(input.y, 0);
          const w = num(input.w, this.width - x);
          const h = num(input.h, this.height - y);
          return { text: picture(this.board, this.scene, { x, y, w: Math.min(w, this.width - x), h: Math.min(h, this.height - y) }) };
        }
        case 'search_library': {
          const words = String(input.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
          const kind = input.kind ? String(input.kind).toLowerCase() : '';
          const pool = input.indoor ? this.library.filter((m) => m.kind === 'prop') : scatterable(this.library);
          const hits = pool.filter((m) => (!kind || m.cat === kind) && words.every((w) => m.name.toLowerCase().includes(w))).slice(0, 25);
          return hits.length ? { text: hits.map(describe).join('\n') } : { text: 'Nothing matches. Try fewer words or another kind.', error: true };
        }
        case 'place_prop': {
          const id = String(input.id);
          const x = num(input.x, 0);
          const y = num(input.y, 0);
          const turns = num(input.turns, 0);
          const why = this.put(id, x, y, turns);
          if (!why) return { text: `Placed ${this.byId.get(id)?.name} at (${x}, ${y}). ${this.status()}` };
          const near = this.nearest(id, x, y, turns);
          return { text: `Not placed: ${why}.${near ? ` The nearest open spot for it is (${near[0]}, ${near[1]}).` : ''}`, error: true };
        }
        case 'place_cluster': {
          const list = ids(input.ids);
          const cx = num(input.x, 0);
          const cy = num(input.y, 0);
          const radius = Math.max(1, Math.min(6, num(input.radius, 3)));
          const count = Math.max(1, Math.min(12, num(input.count, 4)));
          if (!list.length) return { text: 'Give at least one id.', error: true };
          const spots: [number, number][] = [];
          for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) spots.push([cx + dx, cy + dy]);
          const key = ([x, y]: [number, number]) => Math.hypot(x - cx, y - cy) + this.rnd() * 1.4;
          spots.sort((a, b) => key(a) - key(b));
          return this.report(this.fill(list, spots, count), 'cluster');
        }
        case 'place_line': {
          const id = String(input.id);
          const model = this.byId.get(id);
          if (!model) return { text: `No prop called ${id}.`, error: true };
          const turns = num(input.turns, 0);
          const [fw, fd] = footprintOf(model, ((turns % 4) + 4) % 4);
          const x0 = num(input.x0, 0);
          const y0 = num(input.y0, 0);
          const x1 = num(input.x1, 0);
          const y1 = num(input.y1, 0);
          const gap = Math.max(1, num(input.gap, Math.max(fw, fd)));
          const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
          let last: [number, number] | undefined;
          let placed = 0;
          const why: string[] = [];
          for (let step = 0; step <= n; step++) {
            const x = Math.round(x0 + ((x1 - x0) * step) / (n || 1));
            const y = Math.round(y0 + ((y1 - y0) * step) / (n || 1));
            if (last && Math.max(Math.abs(x - last[0]), Math.abs(y - last[1])) < gap) continue;
            const w = this.put(id, x, y, turns);
            if (w) why.push(w);
            else {
              placed++;
              last = [x, y];
            }
          }
          return this.report({ placed, why }, 'line');
        }
        case 'scatter': {
          const list = ids(input.ids);
          const rx = num(input.x, 0);
          const ry = num(input.y, 0);
          const rw = Math.max(1, num(input.w, 4));
          const rh = Math.max(1, num(input.h, 4));
          const count = Math.max(1, Math.min(16, num(input.count, 4)));
          const gap = Math.max(0, num(input.min_gap, 1));
          if (!list.length) return { text: 'Give at least one id.', error: true };
          const spots: [number, number][] = [];
          for (let dy = 0; dy < rh; dy++) for (let dx = 0; dx < rw; dx++) spots.push([rx + dx, ry + dy]);
          for (let i = spots.length - 1; i > 0; i--) {
            const j = Math.floor(this.rnd() * (i + 1));
            [spots[i], spots[j]] = [spots[j], spots[i]];
          }
          const mine: [number, number][] = [];
          return this.report(this.fill(list, spots, count, (x, y) => mine.every(([mx, my]) => Math.max(Math.abs(mx - x), Math.abs(my - y)) > gap), (x, y) => mine.push([x, y])), 'scatter');
        }
        case 'remove_at': {
          const x = this.scene.x0 + num(input.x, 0);
          const y = this.scene.y0 + num(input.y, 0);
          const at = this.placed.findIndex((p) => x >= p.x && x < p.x + p.fw && y >= p.y && y < p.y + p.fd);
          if (at < 0) return { text: 'Nothing you placed covers that square.', error: true };
          const [gone] = this.placed.splice(at, 1);
          this.board.release(gone.x, gone.y, gone.fw, gone.fd);
          this.used.set(gone.model.id, Math.max(0, (this.used.get(gone.model.id) ?? 1) - 1));
          return { text: `Removed ${gone.model.name}. ${this.status()}` };
        }
        case 'remove_props': {
          const x0 = this.scene.x0 + num(input.x, 0);
          const y0 = this.scene.y0 + num(input.y, 0);
          const x1 = x0 + Math.max(1, num(input.w, 1));
          const y1 = y0 + Math.max(1, num(input.h, 1));
          let n = 0;
          for (const p of this.board.input.props) {
            const px = Math.floor(p.x);
            const py = Math.floor(p.y);
            if (this.removed.has(p.id) || px < x0 || py < y0 || px >= x1 || py >= y1) continue;
            this.removed.add(p.id);
            this.board.clearCell(px, py);
            n++;
          }
          return n ? { text: `Took away ${n} props.` } : { text: 'No props stand there.', error: true };
        }
        case 'build_structure': {
          const x = num(input.x, 0);
          const y = num(input.y, 0);
          const w = Math.max(2, Math.min(16, num(input.w, 4)));
          const h = Math.max(2, Math.min(16, num(input.h, 4)));
          if (x < 0 || y < 0 || x + w > this.width || y + h > this.height) return { text: `A ${w} by ${h} building at (${x}, ${y}) runs off the scene (it is ${this.width} by ${this.height}).`, error: true };
          if (!this.board.isOpen(this.scene.x0 + x, this.scene.y0 + y, w, h)) return { text: "That ground isn't all open: a building needs clear squares (. or ,), off the route and the starting zones. Look again and move it.", error: true };
          const material: Material = input.material === 'stone' ? 'stone' : 'wood';
          const openings: Opening[] = (Array.isArray(input.openings) ? input.openings : [])
            .map((o) => o as Record<string, unknown>)
            .filter((o) => ['n', 'e', 's', 'w'].includes(String(o.side)))
            .map((o) => ({ side: String(o.side) as Side, at: num(o.at, 0), kind: (['door', 'doorway', 'window'].includes(String(o.kind)) ? o.kind : 'door') as Opening['kind'] }));
          if (!openings.some((o) => o.kind !== 'window')) return { text: 'A building needs at least one door or doorway in openings, or nobody can get in.', error: true };
          this.build(structurePieces(this.library, this.board.input.mapId, this.scene.x0 + x, this.scene.y0 + y, w, h, material, openings));
          return { text: `Built a ${material} building ${w} by ${h} squares at (${x}, ${y}) with ${openings.length} openings. Its floor is x ${x}..${x + w - 1}, y ${y}..${y + h - 1}. Add rooms with add_wall, then furnish.` };
        }
        case 'add_wall': {
          const x0 = num(input.x0, 0);
          const y0 = num(input.y0, 0);
          const x1 = num(input.x1, x0);
          const y1 = num(input.y1, y0);
          if (x0 !== x1 && y0 !== y1) return { text: 'A wall runs straight: give the same x for a vertical one or the same y for a horizontal one.', error: true };
          const material: Material = input.material === 'stone' ? 'stone' : 'wood';
          const doorways = (Array.isArray(input.doorways) ? input.doorways : []).map((d) => num(d, -1));
          const pieces = wallPieces(this.library, this.board.input.mapId, this.scene.x0 + x0, this.scene.y0 + y0, this.scene.x0 + x1, this.scene.y0 + y1, material, doorways);
          const inside = pieces.filter((p) => this.board.isIndoor(p.x, p.y) && this.board.isIndoor(p.side === 'e' ? p.x + 1 : p.x, p.side === 's' ? p.y + 1 : p.y));
          if (!inside.length) return { text: "That wall isn't inside a building: interior walls go between floor squares.", error: true };
          this.build(inside);
          return { text: `Put up a wall of ${inside.length} squares with ${doorways.filter((d) => d >= 0).length} doorways.` };
        }
        case 'check_route': {
          const r = this.board.routeOpen();
          return r.open ? { text: `The route is open (${r.length} squares from the party to the foes).` } : { text: 'BLOCKED: solid props now cut the party off from the foes. Remove some with remove_at.', error: true };
        }
        case 'finish': {
          this.done = true;
          this.story = String(input.story ?? '').slice(0, 240);
          return { text: 'Scene finished.' };
        }
        default:
          return { text: `No tool called ${name}.`, error: true };
      }
    } catch (e) {
      return { text: e instanceof Error ? e.message : 'That call failed.', error: true };
    }
  }

  /** Places `count` props drawn in turn from `list` at the first spots that take them. */
  private fill(list: string[], spots: [number, number][], count: number, accept: (x: number, y: number) => boolean = () => true, onPlace: (x: number, y: number) => void = () => {}) {
    let placed = 0;
    const why: string[] = [];
    for (let n = 0; n < count; n++) {
      const id = list[n % list.length];
      let done = false;
      for (const [x, y] of spots) {
        if (!accept(x, y)) continue;
        const turns = Math.floor(this.rnd() * 4);
        const w = this.put(id, x, y, turns);
        if (!w) {
          done = true;
          placed++;
          onPlace(x, y);
          break;
        }
        if (this.placed.length >= this.cap) break;
      }
      if (!done) why.push(`${id} found no room`);
      if (this.placed.length >= this.cap) break;
    }
    return { placed, why };
  }

  private report(r: { placed: number; why: string[] }, what: string): { text: string; error?: boolean } {
    const skipped = r.why.length ? ` Skipped ${r.why.length}: ${[...new Set(r.why)].slice(0, 2).join('; ')}.` : '';
    return { text: `${what}: placed ${r.placed}.${skipped} ${this.status()}`, error: r.placed === 0 };
  }
}
