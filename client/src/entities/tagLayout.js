// Name tags on screen (CONTRACT 9.9, polish 2): where each tag lands in the view and which may be
// drawn, so teammates' tags read like Valorant's or COD's, never a pile of letters on the crosshair
// ("NYBRANDT", cold-eyes playtest 2). Pure: screen geometry in, per-tag decisions out; the manager
// (remotePlayers.js) projects, the tag (nameTags.js) fades.
//   - the crosshair stays clear: a friendly tag within CROSS_CLEAR_NEAR of the centre is not drawn,
//     from there it fades in until CROSS_CLEAR_FAR (fractions of the view's height);
//   - no two tags overlap: nearest first (an enemy under the crosshair before every teammate), a tag
//     whose letters would overlap one already placed is hidden; a hidden one comes back only once it
//     clears by DECLUTTER_HYSTERESIS more (no flicker at the edge), and the tag shown keeps its place
//     against one hidden behind it until that one is DECLUTTER_SHOWN_BIAS nearer (no swapping between
//     two teammates shoulder to shoulder);
//   - a teammate out of sight (behind a wall) is OCCLUDED_SCALE the size (and fainter, nameTags.js).
// No allocation per frame: the items are the tags themselves, their fields written in place.

/** Within this share of the view's height from the crosshair a friendly tag is not drawn... */
export const CROSS_CLEAR_NEAR = 0.042;
/** ...and it is drawn in full from this share on (about 32 and 64 px at 768 px). */
export const CROSS_CLEAR_FAR = 0.084;
/** A teammate out of sight: its tag at this share of the size. */
export const OCCLUDED_SCALE = 0.75;
/** Px between two tags' letters before they count as touching. */
export const DECLUTTER_PAD = 3;
/** A hidden tag shows again once it clears the placed ones by this many px more. */
export const DECLUTTER_HYSTERESIS = 6;
/** Metres a hidden teammate must be nearer than the one shown over it before their tags swap. */
export const DECLUTTER_SHOWN_BIAS = 0.5;
/** The tag's canvas: width over height (nameTags.js draws 512 x 128). */
export const TAG_ASPECT = 4;
/** Where a friendly tag's letters and marker sit in its height, from the bottom (canvas rows 18..110 of 128). */
const FRIEND_LO = 0.14;
const FRIEND_HI = 0.86;
/** An enemy's letters alone (rows 36..92). */
const ENEMY_LO = 0.28;
const ENEMY_HI = 0.72;

/**
 * Project a tag's anchor (the bottom centre of its sprite) to the screen: writes `sx`, `sy` (CSS px,
 * y down), `depth` (metres along the view) and `onScreen` on `item`. The camera is its world
 * position and rotation (a unit quaternion), `tanHalfFov` (vertical) and `aspect`; `zoom` magnifies
 * about the centre (a raised scope lens: the world is seen `zoom` times larger there) within the
 * lens circle of radius `lensR` px; a point whose magnified place falls outside it is seen in the
 * plain view around the lens, unmagnified, unless its plain place is under the lens's picture: then
 * it is seen nowhere (`onScreen` false). Writes `lensed` (placed in the lens).
 * @param {any} item @param {number} x @param {number} y @param {number} z
 * @param {{px: number, py: number, pz: number, qx: number, qy: number, qz: number, qw: number, tanHalfFov: number, aspect: number, w: number, h: number, zoom: number, lensR?: number}} cam
 */
export function projectTag(item, x, y, z, cam) {
  const dx = x - cam.px;
  const dy = y - cam.py;
  const dz = z - cam.pz;
  // Rotate by the inverse (conjugate) of the camera's rotation: v' = q* v q.
  const qx = -cam.qx;
  const qy = -cam.qy;
  const qz = -cam.qz;
  const qw = cam.qw;
  const tx = 2 * (qy * dz - qz * dy);
  const ty = 2 * (qz * dx - qx * dz);
  const tz = 2 * (qx * dy - qy * dx);
  const vx = dx + qw * tx + (qy * tz - qz * ty);
  const vy = dy + qw * ty + (qz * tx - qx * tz);
  const vz = dz + qw * tz + (qx * ty - qy * tx);
  const depth = -vz;
  item.depth = depth;
  item.lensed = false;
  if (!(depth > 0.1)) {
    item.onScreen = false;
    return;
  }
  let nx = vx / (depth * cam.tanHalfFov * cam.aspect);
  let ny = vy / (depth * cam.tanHalfFov);
  if (cam.zoom > 1) {
    // In the lens's circle the world is magnified; around it the plain view shows.
    const ox = nx * cam.zoom * (cam.w / 2);
    const oy = ny * cam.zoom * (cam.h / 2);
    const r = cam.lensR || 0;
    if (ox * ox + oy * oy <= r * r) {
      nx *= cam.zoom;
      ny *= cam.zoom;
      item.lensed = true;
    } else if ((ox * ox + oy * oy) / (cam.zoom * cam.zoom) < r * r) {
      // Plain, it lies under the lens's picture: hidden, it takes no place.
      item.onScreen = false;
      return;
    }
  }
  item.sx = ((nx + 1) / 2) * cam.w;
  item.sy = ((1 - ny) / 2) * cam.h;
  item.onScreen = nx > -1.2 && nx < 1.2 && ny > -1.2 && ny < 1.2;
}

/**
 * Write each tag's screen box of letters (`x0 x1 y0 y1`) from its anchor (`sx`, `sy`), its height
 * on screen at full size (`hpx`), its text's share of the canvas width (`textW`), `friendly` and how
 * far it is out of sight (`occl`, 0..1).
 * @param {any} it
 */
function boxOf(it) {
  const h = it.hpx * (1 - (1 - OCCLUDED_SCALE) * it.occl);
  const half = (it.textW * h * TAG_ASPECT) / 2;
  it.x0 = it.sx - half;
  it.x1 = it.sx + half;
  it.y0 = it.sy - (it.friendly ? FRIEND_HI : ENEMY_HI) * h;
  it.y1 = it.sy - (it.friendly ? FRIEND_LO : ENEMY_LO) * h;
}

function overlaps(a, b, pad) {
  return a.x0 - pad < b.x1 && b.x0 - pad < a.x1 && a.y0 - pad < b.y1 && b.y0 - pad < a.y1;
}

/** Nearest first (a tag hidden a frame ago by DECLUTTER_SHOWN_BIAS less near), an enemy (shown only under the crosshair) before every teammate. */
function before(a, b) {
  if (a.friendly !== b.friendly) return !a.friendly;
  return a.dist + (a.hidden ? DECLUTTER_SHOWN_BIAS : 0) < b.dist + (b.hidden ? DECLUTTER_SHOWN_BIAS : 0);
}

/**
 * Decide the frame's tags. Each item carries `sx sy hpx textW friendly dist occl onScreen` and, from
 * the frame before, `hidden`; this writes `clear` (0..1, the crosshair's fade), `hidden` (overlaps a
 * tag placed before it) and the letters' box. `order` is scratch space (an array the caller keeps).
 * @param {any[]} items @param {number} count @param {number} viewH @param {number} viewW @param {number[]} order
 */
export function layoutTags(items, count, viewW, viewH, order) {
  const cx = viewW / 2;
  const cy = viewH / 2;
  const near = CROSS_CLEAR_NEAR * viewH;
  const far = CROSS_CLEAR_FAR * viewH;
  order.length = 0;
  for (let i = 0; i < count; i++) {
    const it = items[i];
    if (!it.onScreen) {
      it.clear = 1;
      it.hidden = false;
      continue;
    }
    boxOf(it);
    if (it.friendly) {
      const ex = it.x0 > cx ? it.x0 - cx : cx > it.x1 ? cx - it.x1 : 0;
      const ey = it.y0 > cy ? it.y0 - cy : cy > it.y1 ? cy - it.y1 : 0;
      const d = Math.sqrt(ex * ex + ey * ey);
      const t = (d - near) / (far - near);
      it.clear = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
    } else it.clear = 1;
    // Insertion into the drawing order (a dozen tags at most).
    let k = order.length;
    order.push(i);
    while (k > 0 && before(it, items[order[k - 1]])) {
      order[k] = order[k - 1];
      k--;
    }
    order[k] = i;
  }
  // Greedy: each tag in order is placed unless its letters meet a tag placed before it. A tag the
  // crosshair keeps (mostly) clear of is no obstacle: it is hardly drawn.
  let placed = 0;
  for (let k = 0; k < order.length; k++) {
    const it = items[order[k]];
    const pad = DECLUTTER_PAD + (it.hidden ? DECLUTTER_HYSTERESIS : 0);
    let hit = false;
    for (let j = 0; j < placed && !hit; j++) hit = overlaps(it, items[order[j]], pad);
    it.hidden = hit;
    if (!hit && it.clear > 0.25) {
      // Keep the placed ones at the front of `order`.
      const tmp = order[placed];
      order[placed] = order[k];
      order[k] = tmp;
      placed++;
    }
  }
}
