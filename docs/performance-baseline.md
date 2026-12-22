# Provisional performance baseline

This is one exploratory browser sample, not a release benchmark. Repeat it on documented reference devices and use the same fixed scene before comparing changes.

## Environment and scenario

- **Captured:** 2026-12-22
- **Hardware:** MacBook Pro (Mac15,6), Apple M3 Pro, 18 GB RAM
- **OS:** macOS 27.3
- **Browser:** Brave, Chromium 154
- **Viewport:** 1466 × 756 CSS px at DPR 2; canvas 1832 × 945 px
- **Build:** local Vite development server, isolated home directory, offline demo, no connected accounts
- **Scene:** 3D enabled, overview camera, clear daytime, three demo agents, manual Balanced profile
- **Power:** `pmset` reported battery discharging at 95%. The browser Battery API returned `charging: true, level: 1`; this ambiguous default is now treated as unknown, so the sample used Balanced explicitly.

## Sample

One rolling five-second sample from `window.__gitkeep.debug().performance`:

| Metric | Result |
| --- | ---: |
| FPS | 29.97 |
| Frame interval, median / p95 | 34.30 / 38.43 ms |
| CPU-side scene frame work, median / p95 | 6.30 / 10.85 ms |
| Latest CPU-side frame work | 8.90 ms |
| Draw calls | 845 |
| Triangles | 262,446 |
| Pixel ratio / shadows | 1.25 / enabled |
| Sample count | 150 |
| JavaScript heap, used / total | 113 / 202 MB |

The WebGL renderer identified ANGLE on Apple M3 Pro / Metal. Chromium's `performance.memory` reports JavaScript heap, not total process or GPU memory. Navigation timing was 3.12 s to DOMContentLoaded and 3.98 s to `load`; exact time to usable controls and a cold process startup were not separately measured.

Balanced's nominal frame budget is 33.3 ms. This sample's frame-interval p95 is above that budget, while the CPU-side scene work p95 is below it. Treat this as a signal to repeat under controlled conditions, not evidence of a regression or a performance pass.

## Still needed

- Repeat with a fixed scene and documented 10/30-agent, encounter, panel, hidden-window and resume scenarios.
- Record OS-level CPU utilization and process memory; the JavaScript heap is only one part of memory use.
- The browser exposes a GPU timer-query extension on this machine, but the app does not collect GPU time yet.
- Measure time to usable controls and true cold startup. Compare Balanced and Performance profiles.
- Repeat on integrated graphics and battery power; do not use shared CI timing as a performance gate.
