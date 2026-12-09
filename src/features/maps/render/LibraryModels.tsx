import { Component, Suspense, useMemo, type ReactNode } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { PropObject, TerrainGrid } from '../types';
import { groundHeight } from './geometry';
import { libraryModelUrl, useLibrary, type LibraryModel } from './library';
import type { FogMode } from './tint';

const DRACO_PATH = '/draco/';

/** A model that fails to load (or isn't built yet) just doesn't draw; the map carries on. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** One library model, cloned so many can stand at once, never hit by the pointer. */
function Mesh({ model, shadows = true }: { model: LibraryModel; shadows?: boolean }) {
  const { scene } = useGLTF(libraryModelUrl(model), DRACO_PATH) as unknown as { scene: THREE.Object3D };
  const clone = useMemo(() => {
    const c = scene.clone(true);
    c.traverse((o) => {
      o.raycast = () => {};
      if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = shadows;
    });
    return c;
  }, [scene, shadows]);
  return <primitive object={clone} />;
}

/** Library props placed on a battle map (PropObjects whose model is `lib:<id>`). */
export function LibraryProps({
  terrain,
  props,
  fade,
  fogMode,
  visible = true,
}: {
  terrain: TerrainGrid;
  props: PropObject[];
  fade: Float32Array | null;
  fogMode: FogMode;
  visible?: boolean;
}) {
  const library = useLibrary();
  if (!library || !visible) return null;
  return (
    <group>
      {props.map((p) => {
        const model = library.get(p.data.model);
        if (!model) return null;
        // Players don't see props on ground they've never seen, same as the catalog props.
        const tile = Math.min(terrain.height - 1, Math.max(0, Math.floor(p.y))) * terrain.width + Math.min(terrain.width - 1, Math.max(0, Math.floor(p.x)));
        if (fogMode === 'player' && fade && fade[tile] >= 0.999) return null;
        return (
          <group key={p.id} position={[p.x, groundHeight(terrain, p.x, p.y) + p.z, p.y]} rotation={[0, p.rot, 0]} scale={p.data.scale}>
            <Quiet>
              <Suspense fallback={null}>
                <Mesh model={model} />
              </Suspense>
            </Quiet>
          </group>
        );
      })}
    </group>
  );
}

/**
 * A round base under a creature: a dark foot and a lit top in its side's colour, as wide as its
 * space. Every token stands on one, with or without a model.
 */
export function MiniBase({ terrain, x, y, cells, color, selected }: { terrain: TerrainGrid; x: number; y: number; cells: number; color: string; selected?: boolean }) {
  const cx = x + cells / 2;
  const cy = y + cells / 2;
  const r = cells * 0.44;
  return (
    <group position={[cx, groundHeight(terrain, cx, cy), cy]}>
      <mesh position={[0, 0.03, 0]} raycast={() => null} castShadow receiveShadow>
        <cylinderGeometry args={[r, r * 1.04, 0.06, 40]} />
        <meshStandardMaterial color="#1b1a1f" roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.065, 0]} raycast={() => null} receiveShadow>
        <cylinderGeometry args={[r * 0.94, r * 0.94, 0.02, 40]} />
        <meshStandardMaterial color={selected ? '#DEC27F' : color} roughness={0.55} metalness={0.15} />
      </mesh>
    </group>
  );
}

/** A creature's model standing on its base, scaled up from one cell by the cells it takes. */
export function TokenModel({ terrain, x, y, cells, model }: { terrain: TerrainGrid; x: number; y: number; cells: number; model: LibraryModel }) {
  const cx = x + cells / 2;
  const cy = y + cells / 2;
  return (
    <group position={[cx, groundHeight(terrain, cx, cy) + 0.075, cy]} scale={cells}>
      <Quiet>
        <Suspense fallback={null}>
          <Mesh model={model} />
        </Suspense>
      </Quiet>
    </group>
  );
}
