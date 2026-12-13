# Authored building runtime assets

## Settlement architecture

The buildings and temple are original procedural meshes. The art direction and earlier exports live in `.census/`. Rebuild the current designs from the repository root using the installed workspace tools. The source tree supplies the original bounding boxes. Keep the output separate from it.

```sh
SOURCE_ROOT="$(mktemp -d)"
git archive e2d66133 plugins/structures/client/assets/authored plugins/temples/client/assets/authored | tar -xf - -C "$SOURCE_ROOT"
node client/scripts/architecture/build.mjs "$SOURCE_ROOT" "$PWD"
node scripts/pack-plain-buildings.mjs
```

Append base IDs to the build command for a partial export. Each includes both quality levels and its fish-free variant where applicable. The builder excludes Durand’s and Flipper & Shrimp.

- Each textured building uses one indexed primitive, one material, a procedural sRGB PNG atlas (512 px low, 1024 px original), baked vertex occlusion, quantized normals and normalized UVs. The loader generates mipmaps. No scene lights are added.
- Ricks keeps the Black Vault’s three glass drums, recessed entrance, plaque and wordmark. A separate 128 px emissive atlas lights the glazing, amber lamps and red beacons.
- Plain GLBs carry geometry and a digest of their base material. The loader supplies that material from the same quality tier. Standalone viewers show untextured geometry. Run the packer to verify the digests.
- The builder fits the whole family to its shared volume and the tightest horizontal limit across its variants. It runs the game’s footprint check before export. Repeated buildings share instanced geometry and materials.

## Approved landmarks

Durand’s uses the Crimson Cabaret with its arched emblem, crimson facade, covered galleries and red lanterns.

Flipper & Shrimp uses the owner-selected C + A revision 4 with baked shading and shared enamel and foliage finishes. Low contains 34,410 triangles and Original contains 65,695. Both have 30 material primitives and retain the 38 embedded PNG images, including painted mascot faces, rock and barnacle maps, and emissive lanterns (strength 6). These multipart assets remain instanced per material; they do not render as one draw call. Water remains static and no scene lights are added. Sources are in `E:\Development\Projects\Terrace\.census\flipper-shrimp-ca\revision-4\`. Refresh both copies and their fitting radius with `python E:\Development\Projects\Terrace\.census\building-kit\integrate_assets.py flipper-shrimp`.

## Rebuilding finished models

The offline finish pass processes both quality levels of Durand’s and Flipper & Shrimp, the skiff, fleet boat, saucers and runtime helicopter. It bakes contact shading into vertex colours and uses KHR_mesh_quantization for the landmark tangent frames.

Start with the unmodified exports from commit `2faa6487`. Keep the source and output trees separate, with repository-relative paths in both. The pass uses the existing workspace tools.

```sh
node client/scripts/finishModels.mjs "$SOURCE_ROOT" "$OUTPUT_ROOT"
```
