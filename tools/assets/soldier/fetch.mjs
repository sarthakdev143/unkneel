// Download the source soldier (CC0, Grab3D) into source/ and check that it is the file the asset was built from.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const URL_GLB = 'https://grab3d.com/dl/soldier-rigged/soldier-rigged.glb';
const SHA256 = 'b1f32017868a6f951c21c45b84646696431e6b4c813d563af37944123f673a59';
const file = new URL('./source/soldier-rigged.glb', import.meta.url);

mkdirSync(new URL('./source/', import.meta.url), { recursive: true });
mkdirSync(new URL('./work/', import.meta.url), { recursive: true });
if (!existsSync(file)) {
  const res = await fetch(URL_GLB);
  if (!res.ok) throw new Error(`download failed: ${res.status} ${URL_GLB}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}
const sha = createHash('sha256').update(readFileSync(file)).digest('hex');
if (sha !== SHA256) throw new Error(`source/soldier-rigged.glb is not the expected file (sha256 ${sha})`);
console.log('source ok', sha);
