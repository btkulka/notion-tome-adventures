/**
 * Buildings for the dresser: floorboards on every square, walls on the edges between squares, doors
 * and windows set into them, interior walls with doorways. The pieces are the library's building set
 * (Kenney's town kit, `part` and `material` in the index): each stands on its own square's tile, a
 * wall on the tile's east edge turned to whichever edge it belongs on. Doors are a wall piece too: a
 * closed door, or an open doorway (toggleDoor swaps one for the other).
 */
import type { LibraryModel } from '../render/library';
import type { PropObject } from '../types';

export type Side = 'n' | 'e' | 's' | 'w';
export type Material = 'wood' | 'stone';
export type Piece = 'wall' | 'door' | 'doorway' | 'window' | 'floor';

/** Turn for each edge: a piece is modelled on the east edge (tactical.sideOf reads it back). */
const TURN: Record<Side, number> = { e: 0, n: Math.PI / 2, w: Math.PI, s: (3 * Math.PI) / 2 };
export const SIDE_INDEX: Record<Side, number> = { e: 0, n: 1, w: 2, s: 3 };

/** The preferred model for each piece, by material; anything with the right part stands in. */
const PREFERRED: Record<Material, Record<Piece, string>> = {
  wood: { wall: 'k-build-wall-wood', door: 'k-build-wall-wood-door', doorway: 'k-build-wall-wood-doorway-square', window: 'k-build-wall-wood-window-shutters', floor: 'k-build-planks' },
  stone: { wall: 'k-build-wall', door: 'k-build-wall-door', doorway: 'k-build-wall-doorway-square', window: 'k-build-wall-window-shutters', floor: 'k-build-planks' },
};

export function pieceModel(library: LibraryModel[], material: Material, piece: Piece): LibraryModel | undefined {
  const want = PREFERRED[material][piece];
  return library.find((m) => m.id === want) ?? library.find((m) => m.part === piece && (piece === 'floor' || m.material === material));
}

/** A piece on square (x, y): a floor, or something standing on one of its edges. */
export function piece(mapId: string, model: LibraryModel, x: number, y: number, side?: Side): Omit<PropObject, 'id'> {
  return { mapId, type: 'prop', x: x + 0.5, y: y + 0.5, z: 0, rot: side ? TURN[side] : 0, hidden: false, data: { model: `lib:${model.id}`, scale: 1 } };
}

export interface Opening {
  side: Side;
  /** Squares along that side from its west or north end. */
  at: number;
  kind?: 'door' | 'doorway' | 'window';
}

/**
 * The pieces of a building w by h squares with its top-left at (x, y): floorboards, and walls all round
 * with the openings asked for. Returns the pieces and, for each, its square and edge (so the board can
 * mark the walls).
 */
export function structurePieces(library: LibraryModel[], mapId: string, x: number, y: number, w: number, h: number, material: Material, openings: Opening[]) {
  const out: { prop: Omit<PropObject, 'id'>; x: number; y: number; side?: Side; kind: Piece }[] = [];
  const floor = pieceModel(library, material, 'floor');
  if (floor) for (let cy = y; cy < y + h; cy++) for (let cx = x; cx < x + w; cx++) out.push({ prop: piece(mapId, floor, cx, cy), x: cx, y: cy, kind: 'floor' });
  const along = (side: Side) => (side === 'n' || side === 's' ? w : h);
  for (const side of ['n', 'e', 's', 'w'] as Side[]) {
    for (let k = 0; k < along(side); k++) {
      const cx = side === 'n' || side === 's' ? x + k : side === 'e' ? x + w - 1 : x;
      const cy = side === 'e' || side === 'w' ? y + k : side === 's' ? y + h - 1 : y;
      const open = openings.find((o) => o.side === side && o.at === k);
      const kind: Piece = open ? (open.kind ?? 'door') : 'wall';
      const model = pieceModel(library, material, kind) ?? pieceModel(library, material, 'wall');
      if (model) out.push({ prop: piece(mapId, model, cx, cy, side), x: cx, y: cy, side, kind });
    }
  }
  return out;
}

/**
 * An interior wall along a grid line, from (x0, y0) to (x1, y1) in square corners: vertical when x0 = x1
 * (between columns x0-1 and x0), horizontal when y0 = y1. Doorways at the offsets given.
 */
export function wallPieces(library: LibraryModel[], mapId: string, x0: number, y0: number, x1: number, y1: number, material: Material, doorways: number[]) {
  const out: { prop: Omit<PropObject, 'id'>; x: number; y: number; side: Side; kind: Piece }[] = [];
  const vertical = x0 === x1;
  const n = vertical ? Math.abs(y1 - y0) : Math.abs(x1 - x0);
  for (let k = 0; k < n; k++) {
    const kind: Piece = doorways.includes(k) ? 'doorway' : 'wall';
    const model = pieceModel(library, material, kind);
    if (!model) continue;
    // A vertical line's wall stands on the east edge of the square to its left; a horizontal one on the south edge of the square above.
    const cx = vertical ? x0 - 1 : Math.min(x0, x1) + k;
    const cy = vertical ? Math.min(y0, y1) + k : y0 - 1;
    const side: Side = vertical ? 'e' : 's';
    out.push({ prop: piece(mapId, model, cx, cy, side), x: cx, y: cy, side, kind });
  }
  return out;
}

/**
 * The doors (shut or open) on the edges of square (x, y): a door piece on the square itself, or on a
 * neighbour's edge facing it. `model` looks a prop's library entry up.
 */
export function doorsAt<P extends { x: number; y: number; rot: number; data: { model: string } }>(props: P[], model: (id: string) => LibraryModel | undefined, x: number, y: number): P[] {
  const STEP: [number, number][] = [[1, 0], [0, -1], [-1, 0], [0, 1]];
  return props.filter((p) => {
    const m = model(p.data.model);
    if (m?.part !== 'door' && m?.part !== 'doorway') return false;
    const px = Math.floor(p.x);
    const py = Math.floor(p.y);
    if (px === x && py === y) return true;
    const [dx, dy] = STEP[((Math.round(p.rot / (Math.PI / 2)) % 4) + 4) % 4];
    return px + dx === x && py + dy === y;
  });
}

/** The other state of a door: a closed door opens to a doorway, a doorway shuts to a door. Undefined if it isn't one. */
export function toggleDoor(library: LibraryModel[], model: LibraryModel): LibraryModel | undefined {
  if (model.part !== 'door' && model.part !== 'doorway') return undefined;
  return pieceModel(library, model.material ?? 'wood', model.part === 'door' ? 'doorway' : 'door');
}
