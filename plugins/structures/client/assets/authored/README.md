# Authored building runtime assets

Ricks uses owner-selected Black Vault concept B, with matching original/low geometry and a fourth sRGB emissive atlas for green glazing, amber lamps and the red beacon. Sources, selected reference, audits and day/night review are in `E:\Development\Projects\Terrace\.census\ricks\`. No scene lights are added. It appears as a rare top-tier inland variant without changing Durand's or coastal selections.

Flipper & Shrimp uses the owner-selected C + A revision 4 with baked shading and shared enamel and foliage finishes. Low contains 34,410 triangles and Original contains 65,695. Both have 30 material primitives and retain the 38 embedded PNG images, including painted mascot faces, rock and barnacle maps, and emissive lanterns (strength 6). These multipart assets remain instanced per material; they do not render as one draw call. Water remains static and no scene lights are added. Sources are in `E:\Development\Projects\Terrace\.census\flipper-shrimp-ca\revision-4\`. Refresh both copies and their fitting radius with `python E:\Development\Projects\Terrace\.census\building-kit\integrate_assets.py flipper-shrimp`.

The other original and low assets, except for plain variants, start from the verified runtime GLBs in `E:\Development\Projects\Terrace\.census\<building-id>\` and its `low` subfolder. Regenerate the input exports, the URL table, shared LOD fitting radii and compression audit with `python E:\Development\Projects\Terrace\.census\building-kit\integrate_assets.py`.

After refreshing the runtime GLBs, run `node scripts/pack-plain-buildings.mjs` from the repository root. Each `-plain.glb` keeps its own geometry, UVs and transforms. The loader binds the base building's material from the same quality tier. A standalone viewer therefore shows the plain file without textures. The packer compares materials, texture bindings, samplers and image bytes. It stores their SHA-256 digest in each packed variant and checks the base again on later runs. If the material changes, refresh both exports together.

Except for the Flipper & Shrimp trial, all maps are embedded UASTC KTX2, with full mip chains. Original uses 2048 maps and detailed geometry; low uses 1024 maps and simplified geometry. Base colour is sRGB, normal and metallic/roughness are linear RGB with no swizzle. Each textured single-part GLB has one mesh, one material and one primitive, using KHR_texture_basisu without mesh compression. The finish pass packs tangent frames with KHR_mesh_quantization, retains the source maps and bakes contact shading into vertex colours.

These are original Terrace assets: newly authored geometry, or improvements to Terrace's first-party procedural originals. The timber house uses newly authored geometry and textures; it does not reuse the old CreativeTrio asset. The Viking longhouse is the previously completed original asset. Editable Blender sources, PNG and KTX2 maps, authoring scripts, provenance, dimensions and renders remain in the census packages. Durand's now uses the owner-selected Crimson Cabaret, with an arched cabaret emblem, crimson facade, covered galleries and red lanterns. All six concept candidates remain preserved in the census archive.

Only the selected quality is loaded. During a switch both sets temporarily coexist; the previous scene resources and textures are disposed after the new set is installed. Repeated buildings share geometry and materials through instancing. Both quality variants use the same fitting radius, measured across both exports, so switching quality does not change building scale, rotation, origin or placement. Uniform fitting keeps rotated buildings over surveyed ground.

## Rebuilding finished models

Start with unmodified, packed exports. The first input set is the asset tree in commit `2faa6487`. Keep the source and output trees separate, with repository-relative paths in both. The finish pass uses the existing workspace tools.

```sh
node client/scripts/finishModels.mjs "$SOURCE_ROOT" "$OUTPUT_ROOT"
node scripts/pack-plain-buildings.mjs "$OUTPUT_ROOT/plugins/structures/client/assets/authored"
```

The second command verifies the plain variants against their newly serialized base materials. The first command also processes both temple tiers, skiffs, fleet boats, saucers and the runtime helicopter. All work happens offline. The atlas coordinates and fittings refer to these specific exports. Recheck them after a source redesign.
