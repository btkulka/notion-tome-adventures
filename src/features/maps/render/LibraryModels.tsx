import { Component, Suspense, useEffect, useMemo, type ReactNode } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { PropObject, TerrainGrid } from '../types';
import { groundHeight } from './geometry';
import { libraryModelUrl, useLibrary, type LibraryModel } from './library';
import { glowBoost } from './grade';
import { fogTint, type FogMode } from './tint';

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

/**
 * A downloaded model's material redone as the kit's are (Lambert, no metal or gloss), so it takes
 * the sun and the night the same way the procedural props beside it do: its colour, texture,
 * cut-outs and transparency kept, tinted by the fog over its square.
 */
function asKit(source: THREE.Material, tint: [number, number, number]): THREE.Material {
  const m = source as THREE.MeshStandardMaterial;
  const out = new THREE.MeshLambertMaterial({
    map: m.map ?? null,
    color: (m.color ?? new THREE.Color(1, 1, 1)).clone().multiply(new THREE.Color(tint[0], tint[1], tint[2])),
    emissive: m.emissive?.clone() ?? new THREE.Color(0, 0, 0),
    emissiveMap: m.emissiveMap ?? null,
    emissiveIntensity: m.emissiveIntensity ?? 1,
    alphaMap: m.alphaMap ?? null,
    normalMap: m.normalMap ?? null,
    ...(m.normalScale ? { normalScale: m.normalScale.clone() } : {}),
    transparent: m.transparent,
    opacity: m.opacity,
    alphaTest: m.alphaTest,
    side: m.side,
    vertexColors: m.vertexColors,
  });
  out.name = source.name;
  // Lit parts (flames, lanterns, runes) brighten under bloom, as the kit's windows do.
  out.onBeforeCompile = (shader) => {
    shader.uniforms.uGlowBoost = glowBoost;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlowBoost;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uGlowBoost;');
  };
  out.customProgramCacheKey = () => 'tome-library-kit';
  return out;
}

/**
 * One library model, cloned so many can stand at once, never hit by the pointer. Props (`kit`)
 * are redrawn with the kit's materials and tinted by the fog; creatures keep their own.
 */
function Mesh({ model, shadows = true, kit = false, tint = WHITE }: { model: LibraryModel; shadows?: boolean; kit?: boolean; tint?: [number, number, number] }) {
  const { scene } = useGLTF(libraryModelUrl(model), DRACO_PATH) as unknown as { scene: THREE.Object3D };
  const key = tint.join(',');
  const clone = useMemo(() => {
    const c = scene.clone(true);
    c.traverse((o) => {
      o.raycast = () => {};
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = mesh.receiveShadow = shadows;
      if (kit) mesh.material = Array.isArray(mesh.material) ? mesh.material.map((x) => asKit(x, tint)) : asKit(mesh.material, tint);
    });
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, shadows, kit, key]);
  useEffect(
    () => () => {
      if (!kit) return;
      clone.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((x) => x.dispose());
      });
    },
    [clone, kit]
  );
  return <primitive object={clone} />;
}

const WHITE: [number, number, number] = [1, 1, 1];

/** The fog's tint over a square, rounded so a fade creeping by doesn't rebuild every prop. */
function tintAt(fade: Float32Array | null, fogMode: FogMode, tile: number): [number, number, number] {
  if (!fade) return WHITE;
  const out = [1, 1, 1];
  fogTint(Math.round(fade[tile] * 12) / 12, fogMode, out);
  return out as [number, number, number];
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
                <Mesh model={model} kit tint={tintAt(fade, fogMode, tile)} />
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
