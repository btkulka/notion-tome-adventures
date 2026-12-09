/**
 * Checks a placement against the board: the dresser never trusts a coordinate it hasn't tested.
 */
import type { PropObject } from '../types';
import type { Board } from './board';
import { footprintOf } from './board';
import type { LibraryModel } from '../render/library';
import type { Placement, Scene } from './types';

/**
 * Puts one scene-local placement on the board if it is on open ground inside its scene; returns the
 * prop object, or why not.
 */
export function placeOne(board: Board, scene: Scene, model: LibraryModel | undefined, p: Placement, mapId: string): { prop: Omit<PropObject, 'id'> } | { why: string } {
  if (!model) return { why: `no prop called ${p.id}` };
  const turns = ((p.turns % 4) + 4) % 4;
  const [fw, fd] = footprintOf(model, turns);
  const x = scene.x0 + p.x;
  const y = scene.y0 + p.y;
  if (p.x < 0 || p.y < 0 || x + fw > scene.x1 || y + fd > scene.y1) return { why: `${p.id} falls outside the scene` };
  if (!board.isOpen(x, y, fw, fd)) return { why: `${p.id} lands on ground that isn't open` };
  board.take(x, y, fw, fd, !!model.solid);
  return {
    prop: {
      mapId,
      type: 'prop',
      x: x + fw / 2,
      y: y + fd / 2,
      z: 0,
      rot: (turns * Math.PI) / 2,
      hidden: false,
      data: { model: `lib:${model.id}`, scale: 1 },
    },
  };
}
