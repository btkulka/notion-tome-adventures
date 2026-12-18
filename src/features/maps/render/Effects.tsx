/**
 * The finishing pass over the map on High quality: contact shade, glow and the
 * colour grade (grade.ts).
 *
 * The scene renders into a half-float buffer, so light brighter than white is
 * kept. N8AO darkens the creases where props, tokens and walls meet the ground
 * and each other. Bloom then spreads only what is far brighter than lit ground
 * (lamplit windows, runes, firelight, sun glints on water): `glowBoost` lifts
 * those glows over its threshold while the pass is on, and leaves them as they
 * were without it. Last, one shader tone maps (three's ACES, the look the map
 * had before) and grades. The painted sky is already in display colours, so
 * it skips the tone mapping: it is the only thing left at the far depth.
 *
 * While this pass is mounted it does the frame's rendering (useFrame priority
 * 1) and the renderer's own tone mapping is off; unmounting puts both back.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { N8AOPostPass } from 'n8ao';
import { BlendFunction, BloomEffect, Effect, EffectAttribute, EffectComposer, EffectPass, RenderPass } from 'postprocessing';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { TerrainGrid } from '../types';
import { biomesAround, easeGrade, glowBoost, gradeFor, NEUTRAL, skyNow, type Grade } from './grade';

/** How far glows are lifted under bloom, so they clear its threshold and lit ground doesn't. */
const BOOST = 2.6;

const GRADE_FRAGMENT = /* glsl */ `
uniform float uExposure;
uniform float uContrast;
uniform float uSaturation;
uniform vec3 uGain;
uniform vec3 uLift;
uniform float uVignette;
uniform float uAspect;

// three's ACES filmic fit, as the renderer applied it before this pass.
vec3 tomeACES(vec3 color) {
  const mat3 inputMat = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 outputMat = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  color *= 1.0 / 0.6;
  color = inputMat * color;
  vec3 a = color * (color + 0.0245786) - 0.000090537;
  vec3 b = color * (0.983729 * color + 0.4329510) + 0.238081;
  color = outputMat * (a / b);
  return clamp(color, 0.0, 1.0);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  vec3 c = inputColor.rgb;
  if (depth < 0.99999) c = tomeACES(c * uExposure);
  // Grade in display terms, so mid-grey stays put and the lift reaches the shadows.
  c = pow(max(c, 0.0), vec3(1.0 / 2.2));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSaturation);
  c = (c - 0.5) * uContrast + 0.5;
  c = c * uGain + uLift * (1.0 - clamp(l, 0.0, 1.0));
  vec2 p = (uv - 0.5) * vec2(uAspect, 1.0);
  c *= 1.0 - uVignette * smoothstep(0.35, 1.05, length(p));
  outputColor = vec4(pow(max(c, 0.0), vec3(2.2)), inputColor.a);
}
`;

class GradeEffect extends Effect {
  constructor() {
    super('TomeGrade', GRADE_FRAGMENT, {
      attributes: EffectAttribute.DEPTH,
      blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform>([
        ['uExposure', new THREE.Uniform(1)],
        ['uContrast', new THREE.Uniform(1)],
        ['uSaturation', new THREE.Uniform(1)],
        ['uGain', new THREE.Uniform(new THREE.Vector3(1, 1, 1))],
        ['uLift', new THREE.Uniform(new THREE.Vector3())],
        ['uVignette', new THREE.Uniform(0)],
        ['uAspect', new THREE.Uniform(1)],
      ]),
    });
  }

  set(g: Grade, aspect: number) {
    const u = this.uniforms;
    u.get('uExposure')!.value = g.exposure;
    u.get('uContrast')!.value = g.contrast;
    u.get('uSaturation')!.value = g.saturation;
    (u.get('uGain')!.value as THREE.Vector3).set(...g.gain);
    (u.get('uLift')!.value as THREE.Vector3).set(...g.lift);
    u.get('uVignette')!.value = g.vignette;
    u.get('uAspect')!.value = aspect;
  }
}

/** Contact shade reach, in tiles: a region tile is a quarter mile, a battle square five feet. */
const AO_RADIUS = { region: 0.12, battle: 0.55 };

export function Effects({ terrain, ao = true }: { terrain: TerrainGrid; ao?: boolean }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);

  const parts = useMemo(() => {
    const composer = new EffectComposer(gl, { frameBufferType: THREE.HalfFloatType });
    composer.addPass(new RenderPass(scene, camera));
    const aoPass = new N8AOPostPass(scene, camera, 1, 1);
    aoPass.setQualityMode('Medium');
    aoPass.configuration.halfRes = true;
    aoPass.configuration.depthAwareUpsampling = true;
    aoPass.configuration.gammaCorrection = false;
    aoPass.configuration.intensity = 2.2;
    aoPass.configuration.color = new THREE.Color(0.05, 0.04, 0.06);
    composer.addPass(aoPass);
    const bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.15, luminanceSmoothing: 0.35, intensity: 0.85, radius: 0.72 });
    const grade = new GradeEffect();
    composer.addPass(new EffectPass(camera, bloom, grade));
    return { composer, aoPass, grade };
  }, [gl, scene, camera]);

  useEffect(() => {
    const radius = terrain.local ? AO_RADIUS.battle : AO_RADIUS.region;
    parts.aoPass.configuration.aoRadius = radius;
    parts.aoPass.configuration.distanceFalloff = radius * 0.6;
  }, [parts, terrain.local]);

  useEffect(() => {
    parts.aoPass.enabled = ao;
  }, [parts, ao]);

  // Sized from the renderer's drawing buffer, so supersampling carries through. Supersampled
  // (High's 2x and up) needs no multisampling on top; stepped down to the screen's density, it does.
  useEffect(() => {
    parts.composer.setSize(size.width, size.height, false);
    parts.composer.multisampling = dpr >= 2 ? 0 : 4;
  }, [parts, size, dpr]);

  // The renderer stops tone mapping (the grade does it) and glows lift while mounted.
  useEffect(() => {
    const before = gl.toneMapping;
    gl.toneMapping = THREE.NoToneMapping;
    glowBoost.value = BOOST;
    return () => {
      gl.toneMapping = before;
      glowBoost.value = 1;
      parts.composer.dispose();
    };
  }, [gl, parts]);

  const live = useRef<Grade>({ ...NEUTRAL, gain: [...NEUTRAL.gain], lift: [...NEUTRAL.lift] });
  const counts = useMemo(() => new Float32Array(32), []);
  const scratch = useMemo(() => ({ dir: new THREE.Vector3() }), []);
  const biomeAt = useRef({ x: NaN, z: NaN, reach: 0, at: -1 });

  useFrame((state, delta) => {
    // Re-count the land in view a few times a second, from where the view's middle meets the ground.
    const b = biomeAt.current;
    const time = state.clock.elapsedTime;
    if (time - b.at > 0.3) {
      b.at = time;
      const cam = state.camera as THREE.OrthographicCamera;
      cam.getWorldDirection(scratch.dir);
      if (scratch.dir.y < -0.01) {
        const t = -cam.position.y / scratch.dir.y;
        b.x = cam.position.x + scratch.dir.x * t;
        b.z = cam.position.z + scratch.dir.z * t;
        b.reach = Math.min(terrain.width, (cam.right - cam.left) / cam.zoom) * 0.35;
      }
      if (Number.isFinite(b.x)) biomesAround(terrain.biomes, terrain.width, terrain.height, b.x, b.z, b.reach, counts);
    }
    const goal = gradeFor(skyNow.state, skyNow.weather, Number.isFinite(b.x) ? counts : null);
    easeGrade(live.current, goal, 1 - Math.exp(-Math.min(delta, 0.1) * 2));
    parts.grade.set(live.current, state.size.width / Math.max(1, state.size.height));
    parts.composer.render(delta);
  }, 1);

  return null;
}
