import * as THREE from 'three';

// Site snapshots carry horizontal bounds only. Resolve the centre against authored
// terrain, including stair treads, ignoring roofs, props and invisible barriers.
// Maps are immutable and have only a handful of centres. A weak key lets the
// entire world go when a player leaves, even if both markers stay loaded.
const floors = new WeakMap();
export function siteFloor(map, x, z) {
  let entries = floors.get(map);
  if (!entries) floors.set(map, entries = []);
  for (const entry of entries) if (entry.x === x && entry.z === z) return entry.height;
  let height = -Infinity;
  for (const s of map.solids || []) {
    if (s.kind !== 'floor' && s.kind !== 'step') continue;
    if (x >= s.min[0] && x <= s.max[0] && z >= s.min[2] && z <= s.max[2]) {
      height = Math.max(height, s.max[1]);
    }
  }
  if (height === -Infinity) height = 0;
  entries.push({ x, z, height });
  return height;
}

export function letterTexture(letter, renderer) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.font = '700 96px "Archivo", "Arial Narrow", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 14;
  g.strokeStyle = 'rgba(6, 8, 10, 0.9)';
  g.strokeText(letter, 64, 68);
  g.fillStyle = '#ffda91';
  g.fillText(letter, 64, 68);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  try {
    renderer?.initTexture?.(texture);
  } catch {
    // The first draw can upload it instead.
  }
  return texture;
}
