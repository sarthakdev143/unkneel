# Map kits: real CC0 props and photo surfaces

Builds a map's **kit pack** (`client/src/world/kits/<kit>/`) and its **photo surfaces**
(`client/src/materials/photo/`) from pinned Poly Haven (and ambientCG) sources (CONTRACT 9.5 "Photo surfaces", 9.7 "Kit
packs"). Every source is CC0 ("Our assets are all licensed as CC0, which is effectively Public Domain
even in jurisdictions that do not support the Public Domain", https://polyhaven.com/license); the build
writes the licence file that ships, `client/src/world/kits/<kit>/LICENSE-CC0.txt`, crediting each one.

## Rebuild

```
cd tools/assets/kit
npm install
node fetch.mjs <kit>                 # download into the cache and check every file's SHA-256
node C:/Users/umesh/.claude/unkneel-tools/heavy.mjs --label "<branch> kit bake" -- node build.mjs <kit>
node build.mjs <kit> --check         # rebuild in memory and compare every output with the lock
```

The cache is `$UNKNEEL_KIT_CACHE` or `~/.cache/unkneel-kit` (outside the repo; CI never downloads: the
outputs are committed and `tests/environment-kits` checks them against the lock). The bake takes a few
minutes of one core (a ray per atlas texel): run it through heavy.mjs on the host laptop.

## A kit is a manifest: `kits/<kit>.json`

```jsonc
{
  "kit": "cordon",
  "modelRes": "1k",                         // the Poly Haven glTF set (geometry is the full model; maps 1k)
  "props": [
    { "id": "kit_barrier", "source": "concrete_road_barrier", "tris": [1500, 600], "bands": [0.3, 0.55] },
    { "id": "kit_shutter_low", "source": "rollershutter_window_02", "nodes": "^rollershutter_window_02 ?$",
      "yaw": 180, "anchor": "wall", "tris": [600, 600] },
    { "id": "kit_crates", "parts": [ { "source": "wooden_military_crate", "at": [0, 0, 0] },
                                      { "source": "wooden_military_crate", "at": [0, 0.455, 0], "yaw": 4 } ],
      "tris": [2400, 960], "bands": [0.455] }
  ],
  "surfaces": [ { "id": "city_brick", "source": "brick_wall_006", "metres": 3.0 } ]
}
```

- `id`: the PropDef id in `shared/props.js` (with `kit: '<kit>'`). `source` + optional `nodes` (a regex
  over node names: `node inspect.mjs <polyhavenId>` lists them; some names end in a space), or `parts`:
  several placements (`at`, `yaw`, `tilt`) of source nodes assembled into one prop.
- The prop's frame (CONTRACT 13.5): turned by `yaw` (degrees), then `anchor` `ground` (default: footprint
  centred, bottom at y = 0), `wall` (centred in x, back face at z = 0, reaching toward -Z), or `none`.
- `tris`: LOD 0 and LOD 1 triangle targets (LOD 0 at most 6,000; LOD 1 about 40 %). Mind the map: a prop placed
  177 times at 560 triangles is 99k of the map's 450k budget.
- `texel`: the prop's weight on the atlas (default 1): more for the cover players hug, less for fixtures
  overhead. `lods[i].texelsPerMetre` pins the density a search found (skips the search).
- `materials`: source materials re-dressed for the opaque bake, `[{ "match": "<regex on the material name>",
  "tint": [r, g, b], "orm": [occlusion, roughness, metalness] }]`: the colour times `tint` (0-1), the ORM flat
  (0-255). Glass a source blends is baked dark and smooth, so the sky's reflection does the rest.
- `bands`: heights where the collision boxes step (`node build.mjs <kit> --boxes` prints the boxes and
  sizes to copy into `shared/props.js`; every LOD must lie within 3 cm of them).
- `surfaces`: a Poly Haven texture set (`Diffuse`, `nor_gl`, `arm` at 2k), or an ambientCG one with
  `"from": "ambientcg"` (e.g. `{ "id": "granite", "source": "Rock030", "from": "ambientcg", "res": "2K-JPG" }`:
  the zip is pinned, its `Color`, `NormalGL`, `Roughness` and, when there is one, `AmbientOcclusion` maps
  unpacked beside it; licence "All ambientCG assets are provided under the Creative Commons CC0 1.0
  Universal License", https://docs.ambientcg.com/license/, quoted in the kit's licence file), that becomes a photo surface of
  that catalogue id (append the row to `shared/materials.js`, palette 0 = the mean the build prints; add
  `client/src/materials/surfaces/<id>.js` with `meta.photo`, see `city_brick.js`).

Adding a source: put it in the manifest, run `node fetch.mjs <kit> --pin` (records its files' hashes and
its credit in `kits/<kit>.lock.json`), build, and commit the manifest, the lock and the outputs together.

## What the build does

1. Gathers the chosen nodes with their world transforms; every triangle keeps its material's maps.
2. Welds by position and simplifies (meshoptimizer, the sloppy pass for many tiny parts) to each LOD's
   target; hard edges past 50 degrees keep split normals.
3. Unwraps every prop of a LOD onto ONE atlas (xatlas; the largest uniform texel density that fits a
   single 2048 page for LOD 0, 1024 for LOD 1).
4. Bakes colour, ORM and the source normal map (re-expressed in the low mesh's tangent frame) by a ray
   from each texel to the source mesh, grows the charts to fill the page, encodes lossy WebP (sharp, pinned).
5. Photo surfaces: resampled to 512 and 1024 (normal at half, ORM at a quarter), colour divided by its
   mean (tint-ready).
6. Writes the outputs and their SHA-256 into the lock, with the per-prop triangle counts and boxes.

Tools: meshoptimizer (MIT), xatlas / xatlasjs (MIT), three and three-mesh-bvh (MIT), glTF Transform
(MIT), jpeg-js (BSD-3-Clause), fflate (MIT): free, and only here (not app dependencies).
