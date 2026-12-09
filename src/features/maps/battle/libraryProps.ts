/**
 * What the rules know of the model library's props: whether one is solid, the
 * cover it gives, its footprint and height. Kept apart from render/library.ts
 * (which loads the index in the browser) so the rules stay pure and run in the
 * Worker too; the library registers itself here once its index has loaded.
 */
import type { LibraryModel } from '../render/library';

type Lookup = (model: string) => LibraryModel | undefined;

let lookup: Lookup | null = null;

/** Called by the library when its index arrives. */
export function registerLibraryProps(get: Lookup): void {
  lookup = get;
}

/** The library entry a `lib:` prop stands for, once the index has loaded. */
export const libraryPropOf = (model: string): LibraryModel | undefined => (model.startsWith('lib:') ? lookup?.(model) : undefined);

/** Squares a library prop covers (width by depth), turned by its rotation. */
export function libraryFootprint(model: LibraryModel, rot = 0): [number, number] {
  const [w, d] = model.footprint ?? [Math.max(1, Math.round(model.size[0])), Math.max(1, Math.round(model.size[2]))];
  return Math.round(rot / (Math.PI / 2)) % 2 ? [d, w] : [w, d];
}

/** The cells a library prop standing at (x, y) covers: its footprint centred on that point. */
export function libraryCells(model: LibraryModel, x: number, y: number, rot = 0): [number, number][] {
  const [fw, fd] = libraryFootprint(model, rot);
  const x0 = Math.floor(x - fw / 2 + 0.01);
  const y0 = Math.floor(y - fd / 2 + 0.01);
  const out: [number, number][] = [];
  for (let cy = y0; cy < y0 + fd; cy++) for (let cx = x0; cx < x0 + fw; cx++) out.push([cx, cy]);
  return out;
}

/**
 * Where a library prop's middle goes so its footprint fills whole squares
 * around the square clicked (an even side reaches one further right or down).
 */
export function snapLibraryProp(model: LibraryModel, cellX: number, cellY: number, rot = 0): [number, number] {
  const [fw, fd] = libraryFootprint(model, rot);
  const x0 = cellX - Math.floor((fw - 1) / 2);
  const y0 = cellY - Math.floor((fd - 1) / 2);
  return [x0 + fw / 2, y0 + fd / 2];
}
