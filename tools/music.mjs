// Drop-in music manifest (client/src/audio/musicFiles.js). Lists the tracks
// found in client/public/music/ by slot name, so the game knows what to play
// without probing for files (no 404s in the console):
//
//   client/public/music/menu.mp3      ->  { "menu": "menu.mp3", ... }
//   client/public/music/tempo.json    ->  { ..., "tempo": { "calm": { "bpm": 96, "beats": 4 } } }   (the reactive slots')
//
// The Vite plugin serves the manifest in dev and writes music/manifest.json
// into the production build.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MUSIC_SLOTS, MUSIC_EXTENSIONS, parseTempo } from '../client/src/audio/musicFiles.js';

export const MUSIC_DIR = resolve(import.meta.dirname, '..', 'client', 'public', 'music');

/**
 * @param {string} [dir]
 * @returns {Record<string, any>} slot -> file name (first match in MUSIC_EXTENSIONS order), plus
 *   `v`: slot -> a stamp of the file's size and time, so a new take under the same name is fetched
 *   fresh instead of from the browser cache.
 */
export function scanMusic(dir = MUSIC_DIR) {
  /** @type {Record<string, any>} */
  const out = {};
  if (!existsSync(dir)) return out;
  const files = readdirSync(dir);
  /** @type {Record<string, string>} */
  const v = {};
  for (const slot of MUSIC_SLOTS) {
    for (const ext of MUSIC_EXTENSIONS) {
      const hit = files.find((f) => f.toLowerCase() === slot + ext);
      if (hit) {
        out[slot] = hit;
        try {
          const st = statSync(join(dir, hit));
          v[slot] = `${st.size.toString(36)}${Math.round(st.mtimeMs).toString(36)}`;
        } catch {
          // unreadable: no stamp
        }
        break;
      }
    }
  }
  if (Object.keys(v).length) out.v = v;
  // The reactive slots' tempo (musicFiles.parseTempo keeps only sane values; a broken file is no tempo).
  if (files.includes('tempo.json')) {
    try {
      const tempo = parseTempo({ tempo: JSON.parse(readFileSync(join(dir, 'tempo.json'), 'utf8')) });
      if (Object.keys(tempo).length) out.tempo = tempo;
    } catch {
      // unreadable: no tempo
    }
  }
  return out;
}

/** Vite plugin: /music/manifest.json in dev, music/manifest.json in the build. */
export function musicManifest(dir = MUSIC_DIR) {
  return {
    name: 'unkneel-music-manifest',
    configureServer(server) {
      server.middlewares.use('/music/manifest.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(JSON.stringify(scanMusic(dir)));
      });
    },
    generateBundle() {
      const found = scanMusic(dir);
      // Absent tracks are fine (music is drop-in and optional), but a tempo.json that is there
      // and unusable must not be dropped silently: the build would ship a manifest that
      // crossfades instead of switching on the bar line.
      if (existsSync(join(dir, 'tempo.json')) && !found.tempo) {
        throw new Error(`unkneel-music-manifest: ${join(dir, 'tempo.json')} is unreadable or names no usable tempo`);
      }
      this.emitFile({ type: 'asset', fileName: 'music/manifest.json', source: `${JSON.stringify(found, null, 2)}\n` });
    },
  };
}
