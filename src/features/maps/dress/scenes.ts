/**
 * Splits a battle map into the scenes the dresser walks through, in the order a fight moves: the
 * party's camp, the ground between, a flank, the foes' ground.
 */
import type { Board } from './board';
import { CELL } from './board';
import type { Role, Scene } from './types';

const MAX_SIDE = 14;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function around(board: Board, cx: number, cy: number, side: number): Pick<Scene, 'x0' | 'y0' | 'x1' | 'y1'> {
  const w = Math.min(side, board.width);
  const h = Math.min(side, board.height);
  const x0 = clamp(Math.round(cx - w / 2), 0, board.width - w);
  const y0 = clamp(Math.round(cy - h / 2), 0, board.height - h);
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}

/** A zone's bounding box, grown a little, as a scene window no bigger than MAX_SIDE. */
function boxAround(board: Board, zone: number[], grow: number): Pick<Scene, 'x0' | 'y0' | 'x1' | 'y1'> | undefined {
  if (!zone.length) return undefined;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const i of zone) {
    const x = i % board.width;
    const y = Math.floor(i / board.width);
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return around(board, (x0 + x1 + 1) / 2, (y0 + y1 + 1) / 2, Math.min(MAX_SIDE, Math.max(x1 - x0 + 1, y1 - y0 + 1) + grow * 2));
}

const openCells = (board: Board, w: Pick<Scene, 'x0' | 'y0' | 'x1' | 'y1'>) => {
  let n = 0;
  for (let y = w.y0; y < w.y1; y++) for (let x = w.x0; x < w.x1; x++) if (board.at(x, y) === CELL.free || board.at(x, y) === CELL.rough) n++;
  return n;
};

/** Props a scene should get, from how thick the map is meant to be. */
const budget = (role: Role, density: number) => {
  const base = { 'party camp': 5, approach: 4, flank: 5, 'foe ground': 6 }[role];
  return Math.max(2, Math.round(base * (0.5 + density)));
};

export function planScenes(board: Board, density: number): Scene[] {
  const scenes: Scene[] = [];
  const add = (name: string, role: Role, w: Pick<Scene, 'x0' | 'y0' | 'x1' | 'y1'> | undefined) => {
    if (w && openCells(board, w) >= 12) scenes.push({ name, role, ...w, budget: budget(role, density) });
  };
  const { zones } = board.input;
  add("The party's camp", 'party camp', boxAround(board, zones.party, 3));

  const route = board.route;
  if (route.length > 8) {
    const at = (f: number) => route[Math.min(route.length - 1, Math.floor(route.length * f))];
    for (const [f, name] of [[0.36, 'The near approach'], [0.64, 'The far approach']] as const) {
      const [x, y] = at(f);
      add(name, 'approach', around(board, x, y, 12));
    }
    // A flank: off the route's middle to whichever side has more room.
    const [mx, my] = at(0.5);
    const a = at(0.4);
    const b = at(0.6);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const sides = [1, -1].map((s) => around(board, mx + nx * s * 7, my + ny * s * 7, 12));
    add('The flank', 'flank', openCells(board, sides[0]) >= openCells(board, sides[1]) ? sides[0] : sides[1]);
  }
  add("The foes' ground", 'foe ground', boxAround(board, zones.foes, 3));
  return scenes;
}
