"""
Normalises downloaded models into the runtime library (public/models/library).

  node scripts/models/run.mjs script scripts/library/normalize.py -- jobs.json [--start 0] [--count 40] [--force]

jobs.json is written by scripts/library/jobs.mjs: [{ id, src, mode, scale, footprint, budget }].
Per model: import, bake the current pose and drop rigs and animation, join, triangulate and
decimate to the budget, stand it on the origin facing -Y, scale it, shrink textures to 512 px and
write <out>/<id>.glb (Draco) plus <id>.json with its size. Resumable: finished ids are skipped.

Modes
  creature  scaled so a Medium creature's space is one cell: an upright figure to 1.15 cells tall,
            anything wider than tall to 0.9 cells across. The token scales it up for Large and bigger.
  tile      a building piece on a 1-unit tile (Kenney's town kit): scaled by `scale`, origin kept so
            walls stay on their tile's edge.
  prop      scaled by `scale` (a factor on the source units, KayKit's metres to cells) or, when the
            job has `feet`, so its longest side is that many feet (5 ft = one cell).
"""
import argparse
import json
import os
import sys
import time

import bpy
import numpy as np

sys.stdout.reconfigure(line_buffering=True)

TEX = 512


def parse():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    p = argparse.ArgumentParser(prog='normalize.py')
    p.add_argument('jobs')
    p.add_argument('--out', default=os.path.join(os.getcwd(), 'public', 'models', 'library'))
    p.add_argument('--start', type=int, default=0)
    p.add_argument('--count', type=int, default=10**6)
    p.add_argument('--force', action='store_true')
    p.add_argument('--minutes', type=float, default=8.0, help='stop starting new models after this long')
    return p.parse_args(argv)


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.armatures):
        for block in list(coll):
            coll.remove(block)


def entry_file(src):
    """The model file: model.glb, or the first .gltf/.glb found under the folder."""
    if os.path.isfile(src):
        return src
    for root, _dirs, files in os.walk(src):
        for ext in ('.glb', '.gltf'):
            for f in sorted(files):
                if f.lower().endswith(ext):
                    return os.path.join(root, f)
    raise FileNotFoundError(src)


def baked_meshes():
    """Every mesh in the scene as a plain mesh object at its current pose (rigs, shape keys and
    parents applied), then everything else deleted."""
    deps = bpy.context.evaluated_depsgraph_get()
    made = []
    # The glTF importer adds an 'Icosphere' as each rig's bone display shape; it isn't part of the model.
    shapes = {pb.custom_shape for o in bpy.context.scene.objects if o.type == 'ARMATURE' for pb in o.pose.bones if pb.custom_shape}
    for obj in list(bpy.context.scene.objects):
        if obj.type != 'MESH' or obj.hide_get() or not obj.data.polygons or obj in shapes:
            continue
        ev = obj.evaluated_get(deps)
        mesh = bpy.data.meshes.new_from_object(ev)
        mesh.transform(obj.matrix_world)
        new = bpy.data.objects.new(obj.name + '_baked', mesh)
        bpy.context.scene.collection.objects.link(new)
        made.append(new)
    for obj in list(bpy.context.scene.objects):
        if obj not in made:
            bpy.data.objects.remove(obj, do_unlink=True)
    return made


def join(objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    return bpy.context.view_layer.objects.active


def tris(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def decimate(obj, budget):
    n = tris(obj)
    if n <= budget:
        return n
    mod = obj.modifiers.new('dec', 'DECIMATE')
    mod.ratio = max(0.005, budget / n)
    mod.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    return tris(obj)


def bounds(obj):
    co = np.empty(len(obj.data.vertices) * 3, dtype=np.float32)
    obj.data.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    return co.min(axis=0), co.max(axis=0), co


def shrink_images():
    for img in bpy.data.images:
        w, h = img.size
        if w > TEX or h > TEX:
            k = TEX / max(w, h)
            img.scale(max(1, int(w * k)), max(1, int(h * k)))


def process(job, outdir):
    clear()
    path = entry_file(job['src'])
    if path.lower().endswith(('.glb', '.gltf')):
        bpy.ops.import_scene.gltf(filepath=path)
    elif path.lower().endswith('.fbx'):
        bpy.ops.import_scene.fbx(filepath=path)
    else:
        bpy.ops.wm.obj_import(filepath=path)
    meshes = baked_meshes()
    if not meshes:
        raise RuntimeError('no mesh in file')
    obj = join(meshes)
    obj.rotation_euler = (0, 0, 0)
    before = tris(obj)
    after = decimate(obj, job.get('budget', 8000))

    lo, hi, co = bounds(obj)
    size = hi - lo
    # Z-up now, front -Y. Centre on the footprint, feet on the ground.
    centre = np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]])
    if job['mode'] == 'creature':
        across = max(size[0], size[1], 1e-6)
        upright = size[2] > 1.3 * across
        s = (1.15 / size[2]) if upright else (0.9 / across)
        if size[2] * s > 2.2:  # a very tall one still shouldn't tower
            s = 2.2 / size[2]
    elif job.get('feet'):
        s = (job['feet'] / 5.0) / max(size[0], size[1], size[2], 1e-6)
    else:
        s = job.get('scale', 1.0)
    if job['mode'] == 'tile':
        # Building pieces keep their origin: a wall stands on its tile's edge, and the tile is one cell.
        centre = np.array([0.0, 0.0, 0.0])
    co = (co - centre) * s
    obj.data.vertices.foreach_set('co', co.astype(np.float32).ravel())
    obj.data.update()
    final = size * s

    shrink_images()
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    path_out = os.path.join(outdir, job['id'] + '.glb')
    bpy.ops.export_scene.gltf(
        filepath=path_out, export_format='GLB', use_selection=True, export_yup=True, export_apply=True,
        export_animations=False, export_cameras=False, export_lights=False, export_skins=False,
        export_image_format='JPEG', export_jpeg_quality=78,
        export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
    )
    meta = {
        'id': job['id'], 'tris': after, 'sourceTris': before,
        'size': [round(float(v), 3) for v in (final[0], final[2], final[1])],  # x, up, depth in cells
        'bytes': os.path.getsize(path_out),
    }
    with open(os.path.join(outdir, job['id'] + '.json'), 'w') as f:
        json.dump(meta, f)
    return meta


def main():
    a = parse()
    jobs = json.load(open(a.jobs))[a.start:a.start + a.count]
    os.makedirs(a.out, exist_ok=True)
    t0 = time.time()
    done = failed = skipped = 0
    for job in jobs:
        if time.time() - t0 > a.minutes * 60:
            print(f'time box reached; run again to continue ({done} this run)')
            break
        if not a.force and os.path.exists(os.path.join(a.out, job['id'] + '.json')):
            skipped += 1
            continue
        try:
            m = process(job, a.out)
            done += 1
            print(f"ok   {job['id']}  {m['sourceTris']} -> {m['tris']} tris  {m['bytes'] / 1e6:.2f} MB  {m['size']}")
        except Exception as e:  # one bad model must not stop the batch
            failed += 1
            print(f"FAIL {job['id']}: {e}")
    print(f'done {done}, failed {failed}, skipped {skipped}')


main()
