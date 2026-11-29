// What a cached Poly Haven model holds, to write its kit entry: every mesh node with its triangles,
// materials and world-space bounds (metres, glTF axes: +Y up).
//
//   node inspect.mjs <polyhavenId> [res]
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { cacheDir } from './kitfile.mjs';

export async function readModel(id, res = '1k') {
  const dir = join(cacheDir(), 'polyhaven', id, res);
  const gltf = readdirSync(dir).find((f) => f.endsWith('.gltf'));
  if (!gltf) throw new Error(`${id}: not in the cache (run fetch.mjs)`);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  return io.read(join(dir, gltf));
}

/** Every node with a mesh, with its world matrix. */
export function meshNodes(doc) {
  const out = [];
  for (const scene of doc.getRoot().listScenes()) {
    scene.traverse((node) => {
      if (node.getMesh()) out.push({ node, name: node.getName(), mesh: node.getMesh(), matrix: node.getWorldMatrix() });
    });
  }
  return out;
}

if (process.argv[1] && process.argv[1].replaceAll('\\', '/').endsWith('inspect.mjs')) {
  const doc = await readModel(process.argv[2], process.argv[3] || '1k');
  let total = 0;
  const all = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const { name, mesh, matrix: m } of meshNodes(doc)) {
    let tris = 0;
    const mats = new Set();
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      tris += (idx ? idx.getCount() : prim.getAttribute('POSITION').getCount()) / 3;
      mats.add(prim.getMaterial()?.getName() || '-');
      const p = prim.getAttribute('POSITION').getArray();
      for (let i = 0; i < p.length; i += 3) {
        const x = m[0] * p[i] + m[4] * p[i + 1] + m[8] * p[i + 2] + m[12];
        const y = m[1] * p[i] + m[5] * p[i + 1] + m[9] * p[i + 2] + m[13];
        const z = m[2] * p[i] + m[6] * p[i + 1] + m[10] * p[i + 2] + m[14];
        for (const [k, v] of [[0, x], [1, y], [2, z]]) {
          b[k] = Math.min(b[k], v);
          b[k + 3] = Math.max(b[k + 3], v);
          all[k] = Math.min(all[k], v);
          all[k + 3] = Math.max(all[k + 3], v);
        }
      }
    }
    total += tris;
    const f = (v) => v.toFixed(2);
    console.log(`${name.padEnd(36)} ${String(tris).padStart(7)} tris  [${mats.size > 3 ? `${mats.size} mats` : [...mats].join(',')}]  x ${f(b[0])}..${f(b[3])} y ${f(b[1])}..${f(b[4])} z ${f(b[2])}..${f(b[5])}`);
  }
  console.log(`total ${total} tris; size ${(all[3] - all[0]).toFixed(2)} x ${(all[4] - all[1]).toFixed(2)} x ${(all[5] - all[2]).toFixed(2)}`);
}
