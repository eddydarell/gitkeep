# GitKeep implementation roadmap

Build a local-first development workspace where the village helps people find work, delegate it, recover context and take real breaks. Keep the core useful on a modest laptop with no paid accounts, AI provider or private configuration.

**First milestone:** A contributor can clone GitKeep, explore a spacious castle district, pick a demo quest, resolve an agent question and take a quiet break. The same actions work with the 3D view disabled.

Start with sections 1–2. Then build sections 3 and 4 in parallel. Connect them for the first milestone before adding more districts. Each checkbox can become a GitHub issue; link its PR and check it off after verification.

## 1. Make a fresh checkout work everywhere

- [x] Choose a supported Node version and canonical package manager. Reconcile `package-lock.json` and `bun.lock` with `package.json`; verify a reproducible clean install before documenting `npm ci` as the default. npm CI install verified on macOS; the matrix covers other platforms.
- [ ] Test the browser app on Linux, Windows and macOS with Git and Node, empty user data, no `.env`, no global agent tools and no configured repositories. Check paths containing spaces, case-sensitive imports, occupied ports and platform-specific shell commands.
- [x] Ship a deterministic demo workspace with fictional repos, quests, agent events, reviews, calendar items and deployment failures. Provide reset and offline demo options. Never contact a real account in demo mode.
- [x] Discover optional tools at runtime, explain missing capabilities in Settings and keep unrelated demo/work features usable. Repository paths and account settings live in user-local storage outside the checkout.
- [x] Add GitHub Actions for clean install, `npm test`, `npm run build` and a demo startup smoke test on all three operating systems. Use temporary data directories, fake adapters and no secrets on pull requests.
- [x] Add a sanitized `.env.example`, `.gitignore` coverage and private vulnerability reporting guidance.
- [ ] Complete a secret/PII/history and third-party asset rights audit before public release. Rotate any exposed secrets and remove or replace assets without clear redistribution rights.
- [ ] Choose a code license with the owner. Document third-party licenses separately, including existing models, music, sounds and fonts. Replace or exclude anything without clear distribution rights.
- [x] Add `CONTRIBUTING.md`, setup/troubleshooting instructions, issue and PR templates, demo screenshots and a short architecture map.
- [ ] Verify the contributor setup on a second machine or clean VM. An isolated fresh clone in a path containing spaces and a new home passed `npm ci`, tests, build and smoke; another machine/VM is still needed.
- [ ] Keep the web app independently runnable. Audit the current macOS Tauri packaging, bundled Node runtime and native APIs before offering Windows/Linux builds. Smoke-test each advertised OS/architecture, updates, shutdown and uninstall in CI or on clean machines.

## 2. Set performance and accessibility requirements

- [ ] Capture a baseline using `window.__gitkeep.debug().performance` and browser profiling. Record hardware, browser, viewport, quality, cold startup, time to usable controls, frame times (median and p95), draw calls, triangles, memory and CPU. Measure GPU time separately where available. A provisional Balanced Mac sample is in `docs/performance-baseline.md`; CPU utilization, GPU time and repeatable scenarios remain outstanding.
- [ ] Add a repeatable demo benchmark: idle, 10 and 30 active agents, weather/encounter, camera crossing districts, open inbox, hidden window and resume. Include integrated graphics and battery power. Save a comparison report with scene changes.
- [ ] Target the existing 30 FPS Balanced and 60 FPS Performance profiles on documented reference devices. Start with p95 frame budgets of 33.3 ms and 16.7 ms respectively. Investigate regressions over 10% in startup, memory or frame time against the same device and scene. Calibrate thresholds from real measurements; avoid timing gates on shared CI runners.
- [ ] Render navigation and work controls before loading the scene. Add a lightweight list view for low-power devices, WebGL failures, reduced motion and users who prefer it. Make every work action keyboard accessible.
- [ ] Preserve Auto quality, adaptive resolution, shadow reduction and hidden-window suspension. Test that timers reconcile on wake, monitoring reconnects and notifications are delivered once.
- [x] Stop the Pomodoro update interval when idle and reduce paused sessions to agent-scan frequency. Keep visibility-change reconciliation and quarter-second updates while running.
- [ ] Share provider subscriptions across views. Batch incoming events, cap retained history, virtualize long lists and back off on failures or rate limits. Keep indexing, model decoding and expensive analysis off the interactive path.
- [ ] Add automated checks for asset size, triangle counts, missing files and duplicate downloads. Set per-district budgets from the baseline. Verify memory stabilizes after ten district switches and repeated panel opens.

## 3. Expand the village before adding more buildings

The current `src/scene/world/TerrainExpansion.ts` extends the shore by 5.4 m per plot. The candidate keep alone has a 12 × 12 m footprint. Reserve a separate district with a courtyard, approaches and open views. Keep the existing small plots for compatible unlocks.

### 3.1 Layout and navigation

- [x] Add an on-demand top-down SVG of live walkability, blockers, paths, water, landmarks, planned unlock plots, current actors, camera position and simulation bounds. Test against the village kit and an empty grid.
- [ ] Extend the debug view with dedicated spawn entrances, seasonal prop labels, camera frustum and measured crowd traffic. Identify props and gathering points to move out of the center.
- [ ] Define districts with stable IDs, bounds, terrain, entrances, paths, interaction points, camera targets and asset references. Keep essential navigation and collision data independent of visual model loading.
- [x] Prototype a 36 × 36 m Castle Hill site, 4 m road and 12 × 12 m castle footprint in an isolated navigation grid. Verify two-way routes and clearance from the existing unlock plots without modifying the live village.
- [ ] Place and visually evaluate the prototype in the live scene. Compare the road with a bridge approach, preserve the unlock reserve, and adjust terrain, paths and castle clearance using crowd and camera tests.
- [ ] Preserve the original square as a meeting place. Move movable stalls, decorations and idle groups toward new districts. If a structure is baked into the village GLB, inspect mesh boundaries and collision before relocating it.
- [ ] Extend the navigation grid, terrain height sampling, shoreline search, camera limits, lighting and shadow coverage. Keep roads continuous and reserve clear sightlines to the guild and castle from the starting view.
- [ ] Test routes in both directions for villagers, agents and patrols. Cover bridge edges, water, collisions, crowd bottlenecks, day/night, winter props, encounters, first-person and cinematic cameras. Extend `test/terrain-expansion.test.ts` and navigation tests.
- [ ] Preserve existing realm progress, saved model overrides and unlock IDs. Provide a fallback to the original village if expansion data fails to load.

### 3.2 District plan

| Area | Destinations and actions | Open space |
| --- | --- | --- |
| Old Town | Quest Board, Guild, Clock Tower, Owl Post | Clear square and meeting benches |
| Castle Hill | Castle dashboard, Treasury budgets, Hall of Records | Courtyard, banners and gardens |
| Scholar's Quarter | Library notes, Wizard's Tower advisor, Cartographer dependencies | Reading grove and paths |
| Workshop district | Blacksmith builds and deployments, Watchtower alerts | Service yard and training ground |
| Riverside | Tavern music, cottage, pets, garden and fishing | Quiet paths, pond and campfire |

- [ ] Reuse existing landmarks and characters where they fit. Add a district map, quick travel and command-palette equivalents. Keep work features available regardless of game progress.
- [ ] Load nearby districts on demand; show distant silhouettes, instance repeated props, merge compatible static meshes per district and limit active shadows. Lower distant NPC update rates without delaying work events. Dispose unused GPU resources safely.
- [ ] Open one district at a time after it passes the navigation, accessibility and performance checks. Keep optional scenery packs independently removable.

### 3.3 Polyfork GLB shortlist

Free low-poly candidates found in the Polyfork catalog. Links identify assets for evaluation. Dimensions are catalog X × Y × Z in metres; counts are per instance. Verify compatibility and rights before bundling.

| Candidate | Dimensions | Triangles | Intended use |
| --- | --- | ---: | --- |
| [Palace keep](https://polyfork.dev/asset/fairy-tale-palace-keep-1e5165) | 12 × 19.85 × 12 | 3,825 | Castle centerpiece |
| [Round tower](https://polyfork.dev/asset/castle-round-tower-cde2e6) | 5.2 × 14.58 × 5.2 | 1,614 | Castle corners |
| [Castle wall](https://polyfork.dev/asset/fairy-tale-castle-wall-c4cd8f) | 4 × 5.8 × 1 | 2,048 | Short, instanced sections |
| [Drawbridge](https://polyfork.dev/asset/castle-drawbridge-3c119c) | 4.2 × 6.94 × 6.94 | 1,224 | Gate approach if traversable |
| [Arched stone bridge](https://polyfork.dev/asset/arched-stone-bridge-9474cf) | 12 × 4.98 × 4 | 860 | Riverside crossing |
| [Human mage](https://polyfork.dev/asset/human-mage-base) | 1.82 × 1.77 × 0.48 | 5,480 | Advisor |
| [Human knight](https://polyfork.dev/asset/human-knight-base) | 1.99 × 1.8 × 1.36 | 6,374 | Guild captain |
| [Court jester](https://polyfork.dev/asset/court-jester-base) | 1.65 × 1.85 × 0.37 | 4,840 | Festivals and breaks |

- [x] Inspect the village and Storybook Sandbox kit contracts and shortlist the free 12 × 12 m palace keep, tower and wall for the castle prototype. Both kits use metre-scale assets; the Storybook wall sections have flat end joints. Polyfork permits redistribution of free GLB meshes under [CC BY 4.0](https://polyfork.dev/licensing), with asset credit and a note of changes.
- [ ] Inspect the remaining candidate assets and their kit contracts before placement. Check grid, connectors, ground origin, visual style and real scale. Preview the assembled castle against the village from normal gameplay angles.
- [x] Record the Starkeeper source, creator, license, attribution, redistribution terms, checksums and optimization steps in `assets/ASSET_MANIFEST.md`.
- [ ] Audit remaining bundled models, audio and fonts; confirm public GitHub and desktop redistribution rights separately. Free download alone does not establish either right.
- [ ] For approved assets, extend `npm run optimize:models` and `src/scene/AssetRegistry.ts`. Keep runtime files small, avoid duplicate binaries and provide local fallbacks. Ensure the default experience requires no Polyfork MCP, account or live CDN.
- [ ] Inspect skeletons and animations before adding characters to `src/scene/unitCatalog.ts`. Verify Idle, Walk and Run, retarget if permitted, and check foot placement, equipment, hit areas and existing override tests.

## 4. Build the first complete workday

- Initial delivery: command search opens existing panels with `Cmd/Ctrl+K`; a 3D-off setting keeps panels available without scene rendering. Full shared action registration, remapping and accessible alternatives for every action remain below.

- [ ] Register shared actions for buildings, panels and `Cmd/Ctrl + K`. Add keyboard navigation, focus restoration, remappable shortcuts and clear permission prompts.
- [x] Add a Today panel with three locally saved priorities per realm, agent attention, PR and work summaries, next timed calendar event, and links to existing panels. Label sample data and show unavailable or connection-error states.
- [ ] Expand Today with quests, deployment blockers, “Continue where I left off,” comprehensive freshness indicators and the Castle destination.
- [ ] Combine agent questions, permissions, failures and review requests into one inbox. Group by workspace, deduplicate by source and revision, and provide inspect, answer, snooze and dismiss actions. Recheck pending approvals before acting.
- [ ] Add morning and evening summaries with source links, an editable standup draft and tomorrow's first task. Start with local templates; make AI summaries optional.
- [ ] Add Command, Focus, Monitoring, Relax and Wind Down presets. Let users choose immediate alerts, deferred summaries and quiet hours. Reuse Pomodoro, peaceful mode, cinematic views and music controls.
- [ ] Deliver a quiet break with a screen-away option, gentle scenery and an optional return summary. Test manual music pauses across breaks, timer pauses, disabled audio and reduced motion.
- [ ] Run the first-milestone scenario from a clean clone in both village and list views. Record startup, frame time and memory changes against section 2.

## 5. Connect projects, quests and knowledge

- [ ] Add workspaces grouping multiple repository realms, with stable IDs and local path mappings. Migrate existing single-repo setups without losing history. Keep account, repository and permission boundaries intact.
- [ ] Restore the last quest, branch, open panels and pinned notes per workspace. Offer an explicit preview before opening IDEs, browser tabs, containers or local services.
- [ ] Extend the Quest Board with personal tasks, subtasks, dependencies, priorities, deadlines and delegated/waiting views. Link branches, worktrees, agent runs, focus time, costs, PRs and deployments.
- [ ] Add board, calendar, backlog and roadmap views over the same records. Start with GitHub and existing work connectors; add Jira and Linear through optional adapters. Confirm external writes and handle stale revisions.
- [ ] Build Library quick capture, Markdown notes, snippets, bookmarks and reminders. Allow pinning a Chronicle entry, agent answer, commit, email reference or file location. Support local export, import, deletion and backup.
- [ ] Index approved sources incrementally for command-palette search. Show source links, exclude secrets and private material by default, and remove indexed data when access is revoked.
- [ ] Suggest a troubleshooting note after a difficult quest. Require review before saving or sharing it with agents. Add a Research view for comparing sources.

## 6. Turn the Guild into an orchestration tool

- [ ] Define reusable agent profiles with roles, prompts, model preferences, tools, repo scope, budgets and appearance. Provide portable examples without credentials or machine paths.
- [ ] Add a capability table per harness for observing, dispatching, answering, pausing and cancelling. Start execution with the existing OpenCode path. Show unsupported actions clearly.
- [ ] Build a mission editor with dependencies, expected outputs, validation steps and approval gates. Reject cycles, conflicting writes and unbounded concurrency. Show the plan and estimated cost before dispatch.
- [ ] Add isolated worktrees with explicit creation and cleanup approval. Preserve dirty-worktree warnings, protect unrelated changes and require separate approval for pushes, merges and deployments.
- [ ] Persist mission progress and a scoped handover notebook with decisions, changed files, test evidence and blockers. Support retry, cancellation and reassignment. Reconcile running jobs after restart before relaunching anything.
- [ ] Add an Orchestration view and Treasury budgets. Distinguish estimated and reported costs; stop new dispatches at configured limits. Test parallel completion, failed dependencies, disconnected tools and duplicate events with fake agents.

## 7. Operations, automation and the advisor

- [ ] Build Blacksmith and Watchtower views for local services, ports, containers, CI, deployed versions and health. Start read-only; make GitHub Actions, Azure DevOps and Dokploy optional. Redact sensitive logs.
- [ ] Link releases to quests, PRs, checks and environments. Show a reviewable release checklist with explicit approvals and a recovery plan.
- [ ] Add configurable rituals for morning setup, quest preparation, validation and shutdown. Provide dry runs, bounded retries, execution logs and a kill switch. Never execute commands imported from an untrusted workspace automatically.
- [ ] Build the advisor on scoped search and shared actions. Cite evidence, show what data leaves the machine, support local models and confirm consequential actions. Treat retrieved text as untrusted input.
- [ ] Add Cartographer dependency views using manifests and static analysis. Distinguish verified dependencies from inferred impact. Cache results by revision and run large scans on demand.

## 8. Make the village a place to unwind

- [ ] Add saved soundscapes with independent rain, fire, wildlife, village and music levels. Respect mute, manual pause, focus preferences and background power limits.
- [ ] Offer optional breathing, eye rest, stretching and scenic walks. Add fishing, gardening, cottage decoration and pets incrementally. Make every activity easy to leave and accessible without precise mouse control.
- [ ] Connect milestones to gardens, landmarks, festivals and a browsable Hall of Records. Reward rest and learning. Avoid streak penalties, pressure to stay online or incentives to waste tokens.
- [ ] Add a compact desktop companion with timer, agent counts and inbox access. Share the existing connection, avoid a second 3D renderer and provide a browser fallback.

## Definition of done for each contribution

- [ ] Include tests for normal use, failures and missing optional dependencies. Run `npm test` and `npm run build` from a clean checkout.
- [ ] Document configuration, data storage, permissions, migrations and rollback where applicable. Include a demo path that another contributor can reproduce.
- [ ] Verify keyboard access, readable labels, reduced motion, mute and low-power behavior. Attach before/after measurements for rendering, polling or startup changes.
- [ ] Review new dependencies and asset rights, update attribution and keep private data out of examples, screenshots, recordings and CI logs.
