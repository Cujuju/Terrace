# Authored temple runtime assets

Original (2048) and low (1024) temple textures come from `E:\Development\Projects\Terrace\.census\temple\`. Both embed three UASTC KTX2 textures with complete mip chains and KHR_texture_basisu. Base colour is sRGB; OpenGL tangent-space normal XYZ and metallic/roughness are linear, without channel swizzle. The runtime mesh uses KHR_mesh_quantization for tangent frames.

The first-party textures were authored in Blender. The census package contains editable sources, maps, reproducible scripts, provenance, validation and finished-model renders. Run `python E:\Development\Projects\Terrace\.census\building-kit\integrate_assets.py` to verify and copy both source exports.

The [offline finish pass](../../../../structures/client/assets/authored/README.md#rebuilding-finished-models) builds five battered terraces, a continuous stair, a recessed shrine and an inlaid crown. Low uses 576 triangles and Original uses 848. Both draw in one material.

The game retains the placement origin, +X entrance, footprint and ground contact. Its celestial crown, placement beacon and legality ghost remain separate runtime effects. The building-quality HUD selection swaps the temple alongside the settlement buildings.
