// Photo decals (CONTRACT 9.7, Photo decals): CC0 ambientCG decal photos (colour with the set's
// opacity for alpha) that tools/assets/kit bakes into a map kit's folder as small WebP files. A
// decal of a photo kind takes one of its kind's photos (by the decal's seed) into the decal atlas
// in place of a painted cell; the files are fetched only by a build that uses the kind.

/** Photo kind -> the URL of each of its photos (Vite hashes and emits the files; Node gets file URLs). */
export const DECAL_PHOTOS = Object.freeze({
  photo_streaks: [
    new URL('./kits/cordon/decal-photo_streaks-0.webp', import.meta.url).href,
    new URL('./kits/cordon/decal-photo_streaks-1.webp', import.meta.url).href,
    new URL('./kits/cordon/decal-photo_streaks-2.webp', import.meta.url).href,
  ],
  photo_streak: [new URL('./kits/cordon/decal-photo_streak-0.webp', import.meta.url).href],
  photo_patch: [new URL('./kits/cordon/decal-photo_patch-0.webp', import.meta.url).href],
  photo_line: [new URL('./kits/cordon/decal-photo_line-0.webp', import.meta.url).href],
});

/** @type {Map<string, any>} url -> decoded image (an ImageBitmap) */
const images = new Map();

/**
 * Fetch and decode the photos of these kinds that are not in yet. Never rejects: a photo that
 * fails is reported and its decals stay blank.
 * @param {Iterable<string>} kinds
 * @param {(source: string, err: unknown) => void} [report]
 */
export async function loadDecalPhotos(kinds, report) {
  const urls = [];
  for (const k of kinds) for (const url of DECAL_PHOTOS[k] || []) if (!images.has(url)) urls.push(url);
  if (urls.length === 0 || typeof fetch !== 'function' || typeof createImageBitmap !== 'function') return;
  await Promise.all(
    urls.map(async (url) => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        images.set(url, await createImageBitmap(await res.blob()));
      } catch (err) {
        images.set(url, null);
        report?.('environment: photo decal', new Error(`${url}: ${(err && err.message) || err}`));
      }
    }),
  );
}

/** The decoded photo `variant` of a kind, or null (not loaded, or failed). */
export function decalPhoto(kind, variant) {
  const list = DECAL_PHOTOS[kind];
  return list ? images.get(list[variant % list.length]) || null : null;
}

/** A cell painter that draws a kind's photo, stretched to the cell. */
export function paintPhoto(kind, variant) {
  return (g, w, h) => {
    const img = decalPhoto(kind, variant);
    if (img) g.drawImage(img, 0, 0, w, h);
  };
}
