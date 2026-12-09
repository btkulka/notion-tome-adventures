import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { propMaterialFar, usePropGeometry } from './models';
import { skyState } from './sky';

/** The map camera looks down the (1, 1, 1) diagonal (MapView), so thumbnails do too. */
const VIEW = new THREE.Vector3(1, 1, 1).normalize();
const SIZE = 128;

const cache = new Map<string, string>();

/**
 * Pictures of prop models at the map's own angle, drawn a few a frame in one
 * small offscreen renderer and kept for the tab. For the entity browser's cards.
 */
export function usePropThumbnails(names: string[]): Record<string, string> {
  const geometry = usePropGeometry();
  const [thumbs, setThumbs] = useState<Record<string, string>>(() => Object.fromEntries(names.filter((n) => cache.has(n)).map((n) => [n, cache.get(n)!])));
  const key = names.join(',');
  useEffect(() => {
    const queue = key.split(',').filter((n) => n && !cache.has(n));
    if (!queue.length) {
      setThumbs(Object.fromEntries(key.split(',').filter((n) => cache.has(n)).map((n) => [n, cache.get(n)!])));
      return;
    }
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(SIZE, SIZE, false);
    const scene = new THREE.Scene();
    const s = skyState(null, undefined);
    const srgb = (c: [number, number, number]) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
    scene.add(new THREE.HemisphereLight(srgb(s.hemi.sky), srgb(s.hemi.ground), s.hemi.intensity));
    const sun = new THREE.DirectionalLight(srgb(s.light.color), s.light.intensity);
    sun.position.set(s.light.dir[0] * 20, s.light.dir[1] * 20, s.light.dir[2] * 20);
    scene.add(sun);
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
    const sphere = new THREE.Sphere();
    let frame = 0;
    const step = () => {
      for (let k = 0; k < 4 && queue.length; k++) {
        const name = queue.shift()!;
        const geo = geometry(name);
        if (!geo) continue;
        if (!geo.boundingBox) geo.computeBoundingBox();
        geo.boundingBox!.getBoundingSphere(sphere);
        const r = sphere.radius * 0.92;
        Object.assign(camera, { left: -r, right: r, top: r, bottom: -r });
        camera.updateProjectionMatrix();
        camera.position.copy(sphere.center).addScaledVector(VIEW, 20);
        camera.lookAt(sphere.center);
        const mesh = new THREE.Mesh(geo, propMaterialFar);
        scene.add(mesh);
        renderer.render(scene, camera);
        cache.set(name, renderer.domElement.toDataURL('image/png'));
        scene.remove(mesh);
      }
      setThumbs(Object.fromEntries(key.split(',').filter((n) => cache.has(n)).map((n) => [n, cache.get(n)!])));
      if (queue.length) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      renderer.dispose();
      renderer.forceContextLoss();
    };
  }, [key, geometry]);
  return thumbs;
}
