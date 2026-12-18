/**
 * The rule-based dresser: what stands in when no model is available, or a model's answer can't be
 * used. It clusters props round anchors, as the model is asked to, and checks every placement the
 * same way. Seeded, so the same map dresses the same way.
 */
import { mulberry32 } from '@btkulka/map-engine/core';
import type { PropObject } from '../types';
import type { Board } from './board';
import { shortlist } from './catalog';
import { placeOne } from './place';
import type { Scene } from './types';
import type { LibraryModel } from '../render/library';

type Prop = Omit<PropObject, 'id'>;

export function dressByRules(board: Board, scene: Scene, library: LibraryModel[], used: Map<string, number>, seed: number): { props: Prop[]; story: string } {
  const rnd = mulberry32(seed >>> 0);
  const menu = shortlist(library, scene.role, used);
  const byId = new Map(library.map((m) => [m.id, m]));
  const props: Prop[] = [];
  if (!menu.length) return { props, story: '' };

  const w = scene.x1 - scene.x0;
  const h = scene.y1 - scene.y0;
  const anchors: [number, number][] = [];
  // Anchors: open squares away from the route, kept apart from each other.
  for (let tries = 0; tries < 80 && anchors.length < 3; tries++) {
    const x = Math.floor(rnd() * w);
    const y = Math.floor(rnd() * h);
    if (!board.isOpen(scene.x0 + x - 1, scene.y0 + y - 1, 3, 3)) continue;
    if (anchors.some(([ax, ay]) => Math.hypot(ax - x, ay - y) < 5)) continue;
    anchors.push([x, y]);
  }
  if (!anchors.length) return { props, story: '' };

  const put = (model: LibraryModel, ax: number, ay: number, reach: number): boolean => {
    for (let tries = 0; tries < 24; tries++) {
      const x = Math.round(ax + (rnd() * 2 - 1) * reach);
      const y = Math.round(ay + (rnd() * 2 - 1) * reach);
      const placed = placeOne(board, scene, model, { id: model.id, x, y, turns: Math.floor(rnd() * 4) }, board.input.mapId);
      if ('prop' in placed) {
        props.push(placed.prop);
        used.set(model.id, (used.get(model.id) ?? 0) + 1);
        return true;
      }
    }
    return false;
  };

  // A camp starts with its fire.
  const fire = scene.role === 'party camp' ? menu.find((m) => /campfire|fire/i.test(m.name)) : undefined;
  if (fire) put(fire, anchors[0][0], anchors[0][1], 0);

  let n = props.length;
  let guard = 0;
  while (n < scene.budget && guard++ < scene.budget * 6) {
    const anchor = anchors[n % anchors.length];
    // Earlier menu entries are the more wanted: bias towards them.
    const model = menu[Math.floor(rnd() * rnd() * menu.length)];
    if ((used.get(model.id) ?? 0) >= 2 + (guard > scene.budget * 3 ? 2 : 0)) continue;
    if (put(model, anchor[0], anchor[1], 3)) n = props.length;
  }
  const names = [...new Set(props.map((p) => byId.get(String(p.data.model).slice(4))?.name).filter(Boolean))].slice(0, 4);
  return { props, story: names.length ? `${scene.name} has ${names.join(', ')}.` : '' };
}
