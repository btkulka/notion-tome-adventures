import { gridAStar, NEIGHBORS_8 } from '@btkulka/map-engine/core';
import type { TilePoint } from '../types';

export { NEIGHBORS_8 };

export interface AStarOptions {
  width: number;
  height: number;
  start: TilePoint;
  goal: TilePoint;
  /**
   * Cost of stepping from tile index `from` to its neighbour `to`.
   * Return Infinity for an impassable step.
   */
  stepCost: (from: number, to: number, diagonal: boolean) => number;
  /** Lowest possible cost of a straight step; keeps the heuristic admissible. */
  minStepCost: number;
  /** Diagonal moves can't cut between two blocked orthogonal tiles. */
  diagonals?: boolean;
}

export interface PathResult {
  path: TilePoint[];
  cost: number;
}

/**
 * A* over a tile grid with octile distance (the map engine's `gridAStar`, which gives
 * identical paths and costs). Returns null when the goal is unreachable.
 */
export function aStar(opts: AStarOptions): PathResult | null {
  const { width, height, start, goal, stepCost, minStepCost } = opts;
  const found = gridAStar({
    start: { x: start[0], y: start[1] },
    goal: { x: goal[0], y: goal[1] },
    bounds: { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1 },
    neighbors: opts.diagonals === false ? 4 : 8,
    heuristic: 'octile',
    minStepCost,
    cost: (fx, fy, tx, ty, diagonal) => stepCost(fy * width + fx, ty * width + tx, diagonal),
  });
  if (!found) return null;
  return { path: found.path.map((s): TilePoint => [s.x, s.y]), cost: found.cost };
}

/** Undirected key for the edge between two adjacent tile indices. */
export function indexEdgeKey(ia: number, ib: number): number {
  return ia < ib ? ia * 1_000_003 + ib : ib * 1_000_003 + ia;
}

/** Undirected key for the edge between two adjacent tiles. */
export function edgeKey(a: TilePoint, b: TilePoint, width: number): number {
  return indexEdgeKey(a[1] * width + a[0], b[1] * width + b[0]);
}

/** Every adjacent-tile edge used by a set of paths (roads, rivers). */
export function collectEdges(paths: TilePoint[][], width: number): Set<number> {
  const edges = new Set<number>();
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) edges.add(edgeKey(path[i - 1], path[i], width));
  }
  return edges;
}
