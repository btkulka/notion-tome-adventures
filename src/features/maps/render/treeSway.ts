/**
 * Trees and reeds lean and swing in the wind (map-engine wave 4, `@btkulka/map-engine/fx`).
 *
 * Every prop shares propMaterial / propMaterialFar, so swaying those would sway the
 * houses too. Swaying props get their own copies of the prop material instead, one
 * pair (near, far) per sway group: the group says how far its tops lean (model
 * units at the top; an instance's scale multiplies it) and the band of the model's
 * height (position.y, model units) over which the sway fades in. The copies keep
 * Tome's own patch (patterns, glowing windows) and the sway chains after it, so the
 * programs are 'tome-props-…|fx-sway' and every group shares them: the groups differ
 * only in uniforms. Their shadows sway too (customDepthMaterial).
 *
 * Settlements, rocks, ruins and landmarks stay on the plain material. GroundDetail's
 * grass tufts sway by themselves already.
 */
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { FX, type SwayBand } from '@btkulka/map-engine/fx';
import { weatherUniforms } from './clouds';
import { propMaterialWith } from './models';

export interface SwayGroup {
  /** Lean at the top of the model, model units. */
  strength: number;
  band: SwayBand;
  /** Model names in the group. */
  names: RegExp;
}

/**
 * Model heights (medium GLB): firs, jungle trees, palms and cypresses 0.5–0.75,
 * the elder firs and oaks 0.85–1.1; oaks, pines, thorns and snags 0.33–0.46;
 * reeds about 0.2. Trunks stay put below the band's start.
 */
export const SWAY_GROUPS = {
  tall: { strength: 0.03, band: [0.08, 0.75], names: /^(fir|elderfir|snowfir|elderoak|jungle|palm|cypress)-\d$/ },
  short: { strength: 0.022, band: [0.06, 0.45], names: /^(oak|pine|thorn|snag)-\d$/ },
  reeds: { strength: 0.03, band: [0.0, 0.21], names: /^reeds-\d$/ },
} satisfies Record<string, SwayGroup>;

export type SwayGroupName = keyof typeof SWAY_GROUPS;

const GROUP_NAMES = Object.keys(SWAY_GROUPS) as SwayGroupName[];

/** The sway group a model belongs to, or null if it stands still. */
export function swayGroupOf(name: string): SwayGroupName | null {
  for (const g of GROUP_NAMES) if (SWAY_GROUPS[g].names.test(name)) return g;
  return null;
}

interface GroupMaterials {
  near: THREE.Material;
  far: THREE.Material;
  depth: THREE.MeshDepthMaterial;
}

const made = new Map<SwayGroupName, GroupMaterials>();

function materialsOf(group: SwayGroupName): GroupMaterials {
  let m = made.get(group);
  if (!m) {
    const { strength, band } = SWAY_GROUPS[group];
    // Tome's onBeforeCompile and program key are set inside propMaterialWith: sway after them.
    const near = propMaterialWith(true);
    const far = propMaterialWith(false);
    FX.sway(near, strength, band);
    FX.sway(far, strength, band);
    m = { near, far, depth: FX.swayDepth(strength, band) };
    made.set(group, m);
  }
  return m;
}

/** The swaying prop material for a model (near or far), or null if it doesn't sway. */
export function swayMaterialFor(name: string, far: boolean): THREE.Material | null {
  const g = swayGroupOf(name);
  return g ? materialsOf(g)[far ? 'far' : 'near'] : null;
}

/** The swaying shadow for a model, or undefined (the default depth material) if it doesn't sway. */
export function swayDepthFor(name: string): THREE.MeshDepthMaterial | undefined {
  const g = swayGroupOf(name);
  return g ? materialsOf(g).depth : undefined;
}

/**
 * Keeps the sway's wind clock on the frame's time and its wind pointing where the
 * clouds drift (weatherUniforms.uWind), so trees lean the way the weather blows.
 * Idempotent: any number of components may call it.
 */
export function useSwayClock(): void {
  useFrame(({ clock }) => {
    FX.setTime(clock.elapsedTime);
    const w = weatherUniforms.uWind.value;
    FX.setWind({ dirX: w.x, dirY: w.y });
  });
}

/**
 * A miniature's own material sways with its group (the minis are fitted to the
 * prop's box, so the band holds). Each mini's material is its own clone (fitMini).
 */
export function swayMini(name: string, material: THREE.Material): void {
  const g = swayGroupOf(name);
  if (g) FX.sway(material, SWAY_GROUPS[g].strength, SWAY_GROUPS[g].band);
}
