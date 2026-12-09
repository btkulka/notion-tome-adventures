/**
 * The dresser's view of a battle map: which cells a prop may stand on, and what is on the ones it
 * may not. Built once per dressing and updated as props go down, so no two scenes overlap.
 */
import { battleStepCost, EDGE, wallBetween } from '../battle/tactical';
import { tokenCells } from '../battle/tokens';
import { aStar } from '../gen/pathfind';
import { isWater } from '../terrain/biomes';
import { isLibraryModel } from '../render/library';
import type { DressInput, Placement } from './types';
import type { LibraryModel } from '../render/library';

/** What a cell holds, for the brief's picture of the ground. */
export const CELL = { free: 0, blocked: 1, rough: 2, party: 3, foes: 4, token: 5, route: 6, prop: 7, dressed: 8 } as const;

export const footprintOf = (model: LibraryModel, turns: number): [number, number] => {
  const [w, d] = model.footprint ?? [1, 1];
  return turns % 2 ? [d, w] : [w, d];
};

export class Board {
  readonly width: number;
  readonly height: number;
  /** One of CELL per cell. */
  readonly cells: Uint8Array;
  /** The way between the two starting zones, kept open for the fight to move through. */
  readonly route: [number, number][];
  /** Cells holding solid dressing, which nobody can walk through. */
  private readonly solid = new Set<number>();
  /** The ground before any dressing, so a prop taken away leaves what was there. */
  private readonly base: Uint8Array;
  private ends: { from: [number, number]; to: [number, number] } | undefined;
  /** Floor squares inside buildings: indoor furniture may stand only here. */
  readonly indoor: Uint8Array;
  /** Walls on square edges (tactical's EDGE bits), the map's own and those built while dressing. */
  readonly walls: Uint8Array;

  constructor(readonly input: DressInput) {
    const { terrain, tactical, zones, tokens, props, library } = input;
    this.width = terrain.width;
    this.height = terrain.height;
    this.cells = new Uint8Array(this.width * this.height);
    this.indoor = new Uint8Array(this.width * this.height);
    this.walls = tactical.wallMove ? tactical.wallMove.slice() : new Uint8Array(this.width * this.height);
    const { cells } = this;
    for (let i = 0; i < cells.length; i++) {
      if (tactical.blocked[i] || isWater(terrain.biomes[i])) cells[i] = CELL.blocked;
      else if (tactical.rough[i]) cells[i] = CELL.rough;
    }
    for (const i of zones.party) cells[i] = CELL.party;
    for (const i of zones.foes) cells[i] = CELL.foes;
    for (const t of tokens) for (const i of tokenCells(terrain, t)) if (i >= 0 && i < cells.length) cells[i] = CELL.token;
    const byId = new Map(library.map((m) => [m.id, m]));
    for (const p of props) {
      const x = Math.floor(p.x);
      const y = Math.floor(p.y);
      const model = isLibraryModel(p.data.model) ? byId.get(p.data.model.slice(4)) : undefined;
      // Building pieces don't fill their square: a floor is somewhere to stand, a wall stands on an edge.
      if (model?.part) {
        if (model.part === 'floor' && x >= 0 && y >= 0 && x < this.width && y < this.height) this.indoor[y * this.width + x] = 1;
        continue;
      }
      if (model) {
        const [fw, fd] = footprintOf(model, Math.round(p.rot / (Math.PI / 2)));
        this.fill(Math.floor(p.x - fw / 2 + 0.01), Math.floor(p.y - fd / 2 + 0.01), fw, fd, CELL.prop);
      } else this.fill(x, y, 1, 1, CELL.prop);
    }
    this.route = this.walk();
    for (const [x, y] of this.route) {
      const i = y * this.width + x;
      if (cells[i] === CELL.free || cells[i] === CELL.rough) cells[i] = CELL.route;
    }
    this.base = cells.slice();
  }

  at(x: number, y: number): number {
    return x < 0 || y < 0 || x >= this.width || y >= this.height ? CELL.blocked : this.cells[y * this.width + x];
  }

  private fill(x: number, y: number, w: number, h: number, value: number) {
    for (let cy = y; cy < y + h; cy++) for (let cx = x; cx < x + w; cx++) if (cx >= 0 && cy >= 0 && cx < this.width && cy < this.height) this.cells[cy * this.width + cx] = value;
  }

  /** Whether a footprint of w by h cells with its top-left at (x, y) is on open ground. */
  isOpen(x: number, y: number, w: number, h: number): boolean {
    for (let cy = y; cy < y + h; cy++) for (let cx = x; cx < x + w; cx++) {
      const c = this.at(cx, cy);
      if (c !== CELL.free && c !== CELL.rough) return false;
    }
    return true;
  }

  /** Puts a footprint down as dressing, so nothing else lands on it; solid dressing also stops anyone walking through. */
  take(x: number, y: number, w: number, h: number, solid = false) {
    this.fill(x, y, w, h, CELL.dressed);
    if (solid) for (let cy = y; cy < y + h; cy++) for (let cx = x; cx < x + w; cx++) this.solid.add(cy * this.width + cx);
  }

  /** Takes dressing away again, leaving the ground as it was. */
  release(x: number, y: number, w: number, h: number) {
    for (let cy = y; cy < y + h; cy++) for (let cx = x; cx < x + w; cx++) {
      const i = cy * this.width + cx;
      if (cx >= 0 && cy >= 0 && cx < this.width && cy < this.height) {
        this.cells[i] = this.base[i];
        this.solid.delete(i);
      }
    }
  }

  /** Clears a cell whose existing prop was taken away, leaving open ground (zones and tokens stay as they are). */
  clearCell(x: number, y: number) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = y * this.width + x;
    if (this.cells[i] !== CELL.prop) return;
    this.cells[i] = isWater(this.input.terrain.biomes[i]) ? CELL.blocked : CELL.free;
    this.base[i] = this.cells[i];
  }

  /** Lays a floor square: indoor from now on. */
  addFloor(x: number, y: number) {
    if (x >= 0 && y >= 0 && x < this.width && y < this.height) this.indoor[y * this.width + x] = 1;
  }

  /** Puts a wall on the edge of square (x, y) on side (0 east, 1 north, 2 west, 3 south), on both squares it parts. */
  addWall(x: number, y: number, side: number) {
    const sides: [number, number, number, number][] = [[EDGE.e, 1, 0, EDGE.w], [EDGE.n, 0, -1, EDGE.s], [EDGE.w, -1, 0, EDGE.e], [EDGE.s, 0, 1, EDGE.n]];
    const [bit, dx, dy, back] = sides[side];
    const inMap = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < this.width && cy < this.height;
    if (inMap(x, y)) this.walls[y * this.width + x] |= bit;
    if (inMap(x + dx, y + dy)) this.walls[(y + dy) * this.width + x + dx] |= back;
  }

  isIndoor(x: number, y: number) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height && this.indoor[y * this.width + x] === 1;
  }

  /** Whether the fight can still get from the party's ground to the foes' with the solid dressing in place. */
  routeOpen(): { open: boolean; length: number } {
    if (!this.ends) return { open: true, length: 0 };
    const step = battleStepCost(this.input.tactical);
    const found = aStar({
      width: this.width, height: this.height, start: this.ends.from, goal: this.ends.to, minStepCost: 1,
      stepCost: (from, to, diagonal) => (this.solid.has(to) || wallBetween(this, this.walls, from, to) ? Infinity : step(from, to, diagonal)),
    });
    return { open: !!found, length: found ? found.path.length : 0 };
  }

  /** Where a placement's footprint falls, or undefined when its model isn't in the library. */
  footprint(p: Placement, model: LibraryModel | undefined): [number, number] | undefined {
    return model ? footprintOf(model, ((p.turns % 4) + 4) % 4) : undefined;
  }

  /** The cell nearest the middle of a zone's cells, snapped onto the zone. */
  private centre(cells: number[]): [number, number] | undefined {
    if (!cells.length) return undefined;
    let sx = 0;
    let sy = 0;
    for (const i of cells) {
      sx += i % this.width;
      sy += Math.floor(i / this.width);
    }
    const mx = sx / cells.length;
    const my = sy / cells.length;
    let best = cells[0];
    let bestD = Infinity;
    for (const i of cells) {
      const d = (i % this.width - mx) ** 2 + (Math.floor(i / this.width) - my) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return [best % this.width, Math.floor(best / this.width)];
  }

  /** The way a fight would run from the party's ground to the foes', or a straight line if the ground blocks it. */
  private walk(): [number, number][] {
    const from = this.centre(this.input.zones.party);
    const to = this.centre(this.input.zones.foes);
    if (!from || !to) return [];
    this.ends = { from, to };
    const found = aStar({ width: this.width, height: this.height, start: from, goal: to, stepCost: battleStepCost(this.input.tactical), minStepCost: 1 });
    if (found) return found.path;
    const steps = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]));
    return Array.from({ length: steps + 1 }, (_, n) => [Math.round(from[0] + ((to[0] - from[0]) * n) / (steps || 1)), Math.round(from[1] + ((to[1] - from[1]) * n) / (steps || 1))] as [number, number]);
  }
}
