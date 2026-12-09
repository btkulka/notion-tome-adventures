/**
 * Draws a battle map's ground detail (detailScatter.ts): grass tufts that sway
 * a little in the wind and pebbles, one instanced mesh each, coloured per
 * instance and darkened by the fog over their square.
 */
import { useEffect, useLayoutEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { TerrainGrid } from '../types';
import { groundDetail, type DetailKind, type DetailSet } from './detailScatter';
import { fogTint, type FogMode } from './tint';

/** A tuft: seven blades fanned round a point, dark at the root and light at the tip. */
function tuftGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const blades = 7;
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * Math.PI * 2 + b * 0.7;
    const lean = 0.03 + 0.025 * (b % 3) / 2;
    const h = 0.09 + 0.06 * ((b * 37) % 5) / 5;
    const w = 0.024;
    const ox = Math.cos(a), oz = Math.sin(a);
    // Root across the blade, tip leaning out.
    pos.push(-oz * w, 0, ox * w, oz * w, 0, -ox * w, ox * lean, h, oz * lean);
    // Bright enough to read against the ground texture under the same light.
    col.push(1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.9, 1.9, 1.9);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  // Lit as if facing up, so a tuft isn't dark on one side and bright on the other.
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let k = 0; k < n.count; k++) n.setXYZ(k, 0, 1, 0);
  return g;
}

/** A pebble: a squashed, faceted stone. */
function pebbleGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.03, 0);
  g.scale(1, 0.55, 0.8);
  g.translate(0, 0.008, 0);
  const col = new Float32Array(g.getAttribute('position').count * 3).fill(1);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

const sway = { value: 0 };

/** Lambert with the tuft's tips swaying by where the tuft stands and the time. */
function detailMaterial(kind: DetailKind): THREE.Material {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: kind === 'tuft' ? THREE.DoubleSide : THREE.FrontSide, flatShading: kind === 'pebble' });
  if (kind === 'tuft') {
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uSway = sway;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uSway;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          {
            vec2 root = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
            float gust = sin(uSway * 1.3 + root.x * 0.7 + root.y * 0.4) * 0.6 + sin(uSway * 2.9 + root.x * 1.9) * 0.4;
            transformed.x += gust * transformed.y * 0.22;
            transformed.z += gust * transformed.y * 0.1;
          }`
        );
    };
    m.customProgramCacheKey = () => 'tome-tuft-1';
  }
  return m;
}

function Detail({ set, fade, fogMode }: { set: DetailSet; fade: Float32Array | null; fogMode: FogMode }) {
  const geometry = useMemo(() => (set.kind === 'tuft' ? tuftGeometry() : pebbleGeometry()), [set.kind]);
  const material = useMemo(() => detailMaterial(set.kind), [set.kind]);
  const mesh = useMemo(() => {
    const m = new THREE.InstancedMesh(geometry, material, Math.max(1, set.count));
    m.count = set.count;
    m.raycast = () => {};
    m.receiveShadow = true;
    m.frustumCulled = false;
    const o = new THREE.Object3D();
    for (let k = 0; k < set.count; k++) {
      o.position.set(set.at[k * 3], set.at[k * 3 + 1], set.at[k * 3 + 2]);
      o.rotation.set(0, set.turn[k], 0);
      o.scale.setScalar(set.size[k]);
      o.updateMatrix();
      m.setMatrixAt(k, o.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
    return m;
  }, [geometry, material, set]);
  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
    mesh.dispose();
  }, [geometry, material, mesh]);

  useLayoutEffect(() => {
    const c = new THREE.Color();
    const tint = [1, 1, 1];
    for (let k = 0; k < set.count; k++) {
      if (fade) fogTint(fade[set.tile[k]], fogMode, tint);
      c.setRGB(set.color[k * 3] * tint[0], set.color[k * 3 + 1] * tint[1], set.color[k * 3 + 2] * tint[2]);
      mesh.setColorAt(k, c);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [mesh, set, fade, fogMode]);

  return <primitive object={mesh} />;
}

/** Grass and pebbles on a battle map's ground; nothing on a region map. */
export function GroundDetail({ terrain, fade, fogMode, density, visible = true }: { terrain: TerrainGrid; fade: Float32Array | null; fogMode: FogMode; density: number; visible?: boolean }) {
  const sets = useMemo(() => groundDetail(terrain, density), [terrain, density]);
  useFrame((_, dt) => {
    sway.value += dt;
  });
  if (!visible) return null;
  return (
    <group>
      {sets.map((set) => set.count > 0 && <Detail key={set.kind} set={set} fade={fade} fogMode={fogMode} />)}
    </group>
  );
}
