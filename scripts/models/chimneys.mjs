/**
 * Where smoke rises from each settlement and camp model, read from the built GLB:
 * writes src/features/maps/render/chimneys.json ({ model: [[x, y, z], ...] }, the
 * model's own glTF space, +Y up, the top of each chimney or the middle of a fire).
 *
 *   node scripts/models/chimneys.mjs [public/models/world-props-medium.glb]
 *
 * Run it after a settlement or camp model changes. Light work (no Blender): it
 * decodes the Draco meshes with draco3d and looks for
 *   - chimneys: settlements.py's house() chimney, a 0.017-square stack poking above
 *     the roof (turned houses read a little wider), 0.045 … 0.11 tall, standing high;
 *   - fires: small, ember-coloured, on the ground (the camp's fire, the northern yard's hearth).
 * Merlons, finials and columns fall outside those sizes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import draco3d from 'draco3d';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const glbPath = path.resolve(root, process.argv[2] ?? 'public/models/world-props-medium.glb');
const outPath = path.join(root, 'src/features/maps/render/chimneys.json');
const WANT = /^(village|town|city|castle)-[a-z]+$|^camp-1$/;

const glb = fs.readFileSync(glbPath);
const jsonLength = glb.readUInt32LE(12);
const gltf = JSON.parse(glb.subarray(20, 20 + jsonLength).toString());
const binStart = 20 + jsonLength + 8;
const dm = await draco3d.createDecoderModule({});

const round = (v) => Math.round(v * 1000) / 1000;
const out = {};

for (const node of gltf.nodes) {
  if (!WANT.test(node.name)) continue;
  const prim = gltf.meshes[node.mesh].primitives[0];
  const ext = prim.extensions.KHR_draco_mesh_compression;
  const view = gltf.bufferViews[ext.bufferView];
  const data = new Int8Array(glb.buffer, glb.byteOffset + binStart + (view.byteOffset ?? 0), view.byteLength);
  const decoder = new dm.Decoder();
  const buffer = new dm.DecoderBuffer();
  buffer.Init(data, data.length);
  const mesh = new dm.Mesh();
  decoder.DecodeBufferToMesh(buffer, mesh);
  const np = mesh.num_points();
  const read = (id) => {
    const attr = decoder.GetAttributeByUniqueId(mesh, id);
    const arr = new dm.DracoFloat32Array();
    decoder.GetAttributeFloatForAllPoints(mesh, attr, arr);
    const n = attr.num_components();
    const outArr = new Float32Array(np * 3);
    for (let i = 0; i < np; i++) for (let k = 0; k < 3; k++) outArr[i * 3 + k] = arr.GetValue(i * n + k);
    dm.destroy(arr);
    return outArr;
  };
  const P = read(ext.attributes.POSITION);
  const C = read(ext.attributes.COLOR_0);

  // Parts: points joined by faces or by sharing a position (flat shading splits them).
  const parent = new Int32Array(np).map((_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  const join = (a, b) => {
    a = find(a);
    b = find(b);
    if (a !== b) parent[a] = b;
  };
  const at = new Map();
  for (let i = 0; i < np; i++) {
    const key = `${P[i * 3].toFixed(4)},${P[i * 3 + 1].toFixed(4)},${P[i * 3 + 2].toFixed(4)}`;
    if (at.has(key)) join(i, at.get(key));
    else at.set(key, i);
  }
  const face = new dm.DracoInt32Array();
  for (let f = 0; f < mesh.num_faces(); f++) {
    decoder.GetFaceFromMesh(mesh, f, face);
    join(face.GetValue(0), face.GetValue(1));
    join(face.GetValue(0), face.GetValue(2));
  }
  const parts = new Map();
  for (let i = 0; i < np; i++) {
    const r = find(i);
    let p = parts.get(r);
    if (!p) parts.set(r, (p = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], rgb: [0, 0, 0], n: 0 }));
    for (let k = 0; k < 3; k++) {
      p.min[k] = Math.min(p.min[k], P[i * 3 + k]);
      p.max[k] = Math.max(p.max[k], P[i * 3 + k]);
      p.rgb[k] += C[i * 3 + k];
    }
    p.n++;
  }

  const spots = [];
  for (const p of parts.values()) {
    const w = p.max[0] - p.min[0];
    const d = p.max[2] - p.min[2];
    const h = p.max[1] - p.min[1];
    const cx = (p.min[0] + p.max[0]) / 2;
    const cz = (p.min[2] + p.max[2]) / 2;
    const chimney = w > 0.015 && d > 0.015 && w < 0.026 && d < 0.026 && h > 0.045 && h < 0.11 && p.max[1] > 0.1;
    const [r, g, b] = p.rgb.map((v) => v / p.n);
    const fire = p.max[1] < 0.04 && r > 0.4 && g / r < 0.4 && b / r < 0.15;
    if (chimney) spots.push([round(cx), round(p.max[1]), round(cz)]);
    else if (fire) spots.push([round(cx), round(p.max[1]), round(cz)]);
  }
  // A stable order, so the subset the map draws is the same on every build.
  spots.sort((a, b) => a[0] - b[0] || a[2] - b[2] || a[1] - b[1]);
  if (spots.length) out[node.name] = spots;
  for (const o of [buffer, mesh, decoder, face]) dm.destroy(o);
}

fs.writeFileSync(outPath, `${JSON.stringify(out, null, 0).replace(/\],"/g, '],\n"').replace(/^\{/, '{\n').replace(/\}$/, '\n}')}\n`);
console.log(Object.entries(out).map(([k, v]) => `${k}: ${v.length}`).join('\n'));
console.log(`wrote ${path.relative(root, outPath)}`);
