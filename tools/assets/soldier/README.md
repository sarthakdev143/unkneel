# The realistic soldier

Builds `client/public/models/soldier/` (CONTRACT 9.9): `soldier.bin` (two LODs bound to the game's
24-bone skeleton) and the JPEG colour, normal and roughness/metal maps of each LOD.

## Source

- **Model**: "Soldier" (rigged), https://grab3d.com/models/characters/soldier/, downloaded 2026-11-13,
  `soldier-rigged.glb`, SHA-256 `b1f32017868a6f951c21c45b84646696431e6b4c813d563af37944123f673a59`.
- **Licence**: CC0 1.0 (public domain dedication by Grab3D), no attribution required. The text is in
  `SOURCE-LICENSE.txt` and ships next to the asset as `LICENSE.txt`; Grab3D's manifest is in
  `source-manifest.json`.
- **AI disclosure**: AI-assisted. Grab3D generated the base mesh and textures with an image-to-3D
  tool (Meshy), cleaned them up in Blender, and rigged them with Meshy Auto-Rig. Stores that ask for
  AI-content disclosure (Steam, for example) count this asset as AI-assisted.

## Rebuild

```
cd tools/assets/soldier
npm install
npm run build
```

1. `fetch.mjs` downloads the source into `source/` and checks its SHA-256.
2. `bake.mjs` welds the 279k-triangle scan by position, simplifies it (meshoptimizer), unwraps a
   fresh atlas (xatlas; the scan's own UVs are shattered into thousands of islands, so any
   decimation smears them), and bakes colour, metal/roughness and the normal map (re-expressed in
   the low mesh's tangent space) by casting a ray from each texel to the scan.
   LOD 0: 6000 triangles, 1024 colour / 512 normal / 256 ORM. LOD 1: 2400 triangles, 512 / 256 / 128.
3. `convert.mjs` turns the mesh to face -Z, curls the open fingers into a grip, maps the scan's 24
   joints onto ours by hierarchy, and writes per-bone inverse bind matrices that carry each part
   onto our joint (snap, direction, stretch along the bone) while the vertices stay in the source's
   bind pose. It checks that our skeleton, posed as the source, reproduces the mesh exactly.

`source/` and `work/` are not committed. The tests in `tests/characters-scan.test.js` check the
result: the triangle budget, a valid skin, every bone's skin along its own bone, the provenance.
