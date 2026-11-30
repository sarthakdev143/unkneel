// The kit manifest (kits/<kit>.json, written by hand) and its lock (kits/<kit>.lock.json, written by
// fetch --pin and build): where the sources are, what each becomes, and the SHA-256 of every source
// file and every output. No absolute path is ever written to either.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOOL = fileURLToPath(new URL('.', import.meta.url));
export const REPO = join(TOOL, '..', '..', '..');

/** The download cache, outside the repo. */
export const cacheDir = () => process.env.UNKNEEL_KIT_CACHE || join(homedir(), '.cache', 'unkneel-kit');

export function readKit(name) {
  if (!/^[a-z][a-z0-9_]*$/.test(name || '')) throw new Error(`bad kit name "${name}"`);
  return JSON.parse(readFileSync(join(TOOL, 'kits', `${name}.json`), 'utf8'));
}

export function readLock(name) {
  const file = join(TOOL, 'kits', `${name}.lock.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { credits: {}, sources: {}, outputs: {}, props: {} };
}

export function writeLock(name, lock) {
  const sorted = { credits: lock.credits || {}, sources: lock.sources || {}, outputs: lock.outputs || {}, props: lock.props || {} };
  writeFileSync(join(TOOL, 'kits', `${name}.lock.json`), `${JSON.stringify(sorted, null, 2)}\n`);
}

/** Every Poly Haven download a kit needs: one per prop source model and one per surface texture set. */
export function sourceList(kit) {
  const out = new Map();
  for (const p of kit.props || []) {
    for (const part of p.parts || [{ source: p.source }]) {
      const key = `model:${part.source}`;
      if (!out.has(key)) out.set(key, { type: 'model', id: part.source, res: kit.modelRes || '1k' });
    }
  }
  for (const d of kit.decals || []) {
    for (const id of d.sources) out.set(`acg:${id}`, { type: 'texture', from: 'ambientcg', id, res: d.res || '1K-JPG' });
  }
  for (const s of kit.surfaces || []) {
    if (s.from === 'ambientcg') out.set(`acg:${s.source}`, { type: 'texture', from: 'ambientcg', id: s.source, res: s.res || '2K-JPG' });
    else out.set(`tex:${s.source}`, { type: 'texture', from: 'polyhaven', id: s.source, res: s.res || '2k', maps: ['Diffuse', 'nor_gl', 'arm'] });
  }
  return [...out.values()];
}

/** Where a source's files live under the cache (and in the lock's keys). */
export const sourceDir = (src) => `${src.from === 'ambientcg' ? 'ambientcg' : 'polyhaven'}/${src.id}/${src.res}`;
/** A source's page (the licence file and the credits name it). */
export const sourcePage = (src) => (src.from === 'ambientcg' ? `https://ambientcg.com/a/${src.id}` : `https://polyhaven.com/a/${src.id}`);
