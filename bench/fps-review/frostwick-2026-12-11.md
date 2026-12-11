# Frostwick Hollows · 11 December 2026

[Measurements](./frostwick-2026-12-11.json) · [Performance review #535](https://github.com/Cujuju/Terrace/issues/535)

## Gameplay

The largest repeatable gain was during **continuous sculpting**. The client spent less CPU time surveying nearby building sites, and the terrain rebuild queue stayed shorter. Camera motion still had an intermittent long pause.

Each run used a fresh copy of the 512 × 512 Frostwick fixture. Baseline A ran on clean `17fc8f6b` before editing. B ran on `a30cf2da` and the repeat B2 on `78d7a022` with a compact dialog change and a long-animation-frame observer. All used a visible, focused Chrome 156 headless tab on an M4 Max, non-fallback WebGPU Metal 3, hardware timestamps, GPU meshing, 1200 × 900 pixels, DPR 1, 4× MSAA and the display-refresh setting. The observed ceiling was about 60 FPS.

| Retained sculpt windows | A | B | B2 |
| --- | ---: | ---: | ---: |
| Frames above 7.14 ms CPU work | 199 / 900 | 1 / 901 | 2 / 901 |
| CPU work p95 by window, ms | 8.2, 7.7, 7.8 | 6.0, 6.1, 5.9 | 6.3, 6.2, 5.9 |
| Frame interval p99 by window, ms | 26.6, 23.1, 23.2 | 21.5, 22.0, 22.2 | 19.6, 19.2, 19.2 |
| Longest interval, ms | 43.8 | 25.2 | 21.5 |
| Pending terrain at window ends | 38, 37, 62 | 1, 0, 1 | 0, 4, 1 |

The CPU threshold comes from the game's 140 FPS design target. It measures work per frame. Actual presentation can also stall on the GPU, the browser or the OS. The live runs do not establish 140 FPS, a global frame-rate gain or long-session stability. Lighting, weather and draw counts varied.

| Longest retained interval, ms | A | B | B2 |
| --- | ---: | ---: | ---: |
| Overview | 19.9 | 18.2 | 22.1 |
| Orbit | 20.6 | **374.9** | 21.7 |
| Close view | 25.9 | 30.4 | 20.6 |

B's first measured orbit window contained 372.3 ms of work in one frame, multiple plugin budget warnings and no pending terrain at the window boundary. No matching server stall was logged. Its cause remains open in [#614](https://github.com/Cujuju/Terrace/issues/614). A separate diagnostic sculpt run before the ground optimization reached 154.7 ms. Neither observation isolates a cause.

### Replay method

Use the development client with `?perflog` and the [FPS workflow](./README.md). Wait for a loaded world, zero pending terrain and the terrain hold to clear. Capture successive five-second `__terracePerf.stats()` windows. The JSON keeps the first window of each phase for diagnostics. Discard it from comparisons because it crosses the phase boundary. For overview, also omit two loading windows from every arm. A still had shader activity during those windows and a 214.6 ms interval. The initial sculpt transition in A reached 119 ms.

1. Hold the initial camera for five windows. Orbit about its up axis for four windows, using a sinusoidal ±30° sweep with a six-second period.
2. Restore the initial pose and center-pick the terrain. Keep that view direction, set the target to the drawn surface at (306, 306), move to distance 12 and hold for three windows.
3. Send a radius-four sculpt every 120 ms via the normal connection and prediction path, alternating direction every 16 sends for four windows. Each full replay sent 165 intents. Sends do not imply server acceptance.

## Isolated measurements

| Workload | Control | Updated | Method |
| --- | ---: | ---: | --- |
| Sky GPU median | 0.980 ms | 0.504 ms | Two A-B-B-A rounds, 240 timestamps per arm |
| Cell-center scan | 74.65 ms | 20.20 ms | 8 warmed scans per arm |
| Local site placement | 6.65 ms | 3.35 ms | 20 warmed passes per arm |
| All site placement | 34.65 ms | 23.45 ms | 20 warmed passes per arm |
| One fire, bytes per update | 606,208 | 296 | Same 14 writes per frame, seven updates |
| Building textures per quality | 124 | 109 | Low, Original, Original, Low |

### Terrain

Only the exact quantized center of a non-layered sample takes the fast path. All the other corner weights vanish there. Fanned contours also retain clearance from sample centers. Layered and fractional lookups retain the original path. See [ground lookup](../../shared/src/drawnGround.ts) and [contour clearance](../../shared/src/drawnSquare.ts).

The A-B-B-A replay changed only that shortcut. Scan the 262,144 world cells through `drawnGroundYAt` twice for warmup and four more times per arm. There were 101,761 available cells. The complete array digest including missing values matched. For placements, replay the 321 saved site coordinates and tiers with a fixed model kind, four warmup and ten measured passes per block. Invalidate every site or increment the revision inside a 16-cell half-width around the center pick. All four runs agreed on the output digest including 133 placements, 14 skiffs and 188 sites awaiting ground.

#### Only the ground lookup changed

A separate live A-B-B-A run kept the new sky, fire, models and HUD in all four arms. Switch only the shared ground lookup between its pre-change and optimized versions. For each fresh world, wait 12.5 seconds after setup, take two near windows and then four sculpt windows using the same camera and stroke pattern. Drop the transition window in each phase. Counts and durations below cover the three retained sculpt windows per arm.

| Run | Sent | CPU over budget | CPU p95, ms | Interval p99, ms | Max interval, ms | Terrain pending |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A1 | 165 | 126 / 902 | 7.5, 7.3, 7.6 | 23.4, 22.6, 23.9 | 25.9 | 43, 27, 20 |
| B1 | 166 | 1 / 902 | 5.7, 6.0, 5.8 | 21.9, 21.8, 21.2 | 24.0 | 0, 0, 3 |
| B2 | 165 | 0 / 902 | 5.7, 5.7, 5.7 | 19.0, 19.1, 18.5 | 23.3 | 0, 4, 1 |
| A2 | 164 | 167 / 891 | 8.1, 7.5, 7.7 | 27.8, 23.4, 24.4 | 161.0 | 52, 28, 35 |

Keep editable terrain as meshes. [The renderer](../../client/src/render/terrainMeshes.ts) groups 8 × 8 chunks of 16 × 16 cells, giving 16 potential terrain batches in a fully revealed 512 × 512 world. [The picker](../../client/src/terrain/pick/cellHit.ts) resolves drawn spans, including cave roofs and vertical faces. Flat tiles would need depth, occlusion and invalidation logic as the camera rotates or the player edits land. Sprites fit particles and distant decoration. This is an architecture assessment. No sprite terrain prototype was timed.

Across the retained windows, 293 of 1,793 control frames exceeded the CPU budget, versus 1 of 1,804 optimized frames. The median of the six window-level work p95 values fell from 7.55 to 5.70 ms. The corresponding median of interval p99 values fell from 23.65 to 20.15 ms. These are summaries of windows, not pooled frame percentiles. The final control had a 161 ms stall. The first control also exceeded budget frequently without that stall.

### Sky, fire and authored models

- The shader clamps a cosine-derived base before a fractional power. Non-finite channel counts in the isolated bake and gas pass went from 256 and 16,768 to zero. The star comparison held this fix constant and switched between the full buffer and its visible prefix. Each block discarded ten warmups before 60 GPU timestamps. The default view submitted 281,727 of 838,897 stars. The world anchor keeps the full set. Whole-game A-B-B-A windows overlapped in GPU time.
- One steady fire at intensity 0.7 exercised both flame layers, smoke and scar. Count writes to instance buffers after allocation. Seven successive frames matched their arm's byte count. The burn and sky captures in both anchors matched their respective checksums before and after the upload and draw reductions.
- Five plain variants per quality shared 30 identical KTX2 maps with their bases. Geometry bytes, accessors and transforms matched. In each of four loads, all 65 parts matched on counts, material names and top mip hashes or uncompressed image dimensions. The files shrank by 25,417,592 bytes including the saved material digests. Unique compressed mip payloads fell by 20,971,920 bytes on Low and 83,886,480 bytes on Original. These are payload sizes, not driver memory measurements. See [asset refresh instructions](../../plugins/structures/client/assets/authored/README.md).

### HUD

Chrome touch emulation found 18 obstructed button centers across ten baseline viewports. At 390 × 844 both Carve and direction were obscured. At 844 × 390 control settings had 26 px of height and now have 366 px. The final sweep covered 25 sizes and five brush modes with 2,600 button and slider center checks. All passed. Every controls dialog scrolled to its end and could be dismissed. Physical phone behavior remains unmeasured.

A follow-up sweep of 12 sizes found six settings panels crossing the left edge. At 480 × 230 the panel moved from x = −172 to x = 88. Short landscape screens now scroll the tool strip horizontally. All 1,248 control centers were reachable after scrolling, and every panel opened, scrolled to the end and closed.
