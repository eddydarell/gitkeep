# Gitkeep

A local-first medieval village for observing OpenCode agents, browsing GitHub Issues/Projects, and dispatching confirmed quests into existing worktrees.

## Run locally

Requirements: Node.js 20+ and Git. OpenCode and GitHub CLI are optional; demo mode works without them.

```sh
npm install
npm run dev
```

Open <http://127.0.0.1:5173>. The bridge binds only to `127.0.0.1:4174`. To build and serve the production app:

```sh
npm run build
NODE_ENV=production npm start
```

## Data and privacy

Village configuration and chronicle metadata are stored in `~/.gitkeep/gitkeep.json` with user-only file permissions. Chronicle retention is unlimited until the file is deleted. Gitkeep stores timestamps, session IDs, neutral agent labels, states and validated tool names. For cost tracking it also stores, per session, token counts, the model identifier and cost figures (USD), plus per-day totals. For PR deployments it also stores a bounded, account-scoped set of reached milestones (repository/PR identifiers, merge/deployed commits, environment, evidence link and timestamp), so known arrivals survive restarts and rollbacks. It does not persist issue bodies, PR titles or bodies, prompts, arguments, event paths, reasoning, or tool output. Quest prompts and issue context are sent directly to OpenCode and are not stored by Gitkeep. Delete this file to clear locally stored Gitkeep history and configuration.

The bridge accepts loopback connections only and rejects cross-origin or unguarded mutation requests. GitHub is optional for session monitoring. Quest dispatch requires an explicit confirmation in the Quest Board, uses an existing worktree, and requires a separate acknowledgement for dirty worktrees. Permission responses include allow once, deny, and always allow (with an additional confirmation). Optional macOS notifications expose only the repository and neutral agent label.

## OpenCode integration

Gitkeep discovers the registered OpenCode V2 local service using `@opencode/client`. The user explicitly chooses **Discover / start OpenCode** in Setup if it is not already available. Stream failures trigger rediscovery, worktree session reconciliation, and resubscription; live events do not provide replay, so missing intervals cannot always be recovered.

For direct terminal work, choose a live realm and click **CLI**. Gitkeep opens macOS Terminal at that repository with `opencode <repository-path>`; prompts started there use the shared service and appear in that realm as events arrive.

### What agents are seen doing

Only event types and validated tool names are read; arguments and output never are.

| Activity | Triggered by | Animation |
|---|---|---|
| Thinking | reasoning / step started | hand to chin |
| Writing | assistant text started | quill and scroll |
| Reading | `read`, `grep`, `glob`, `list`… | reading a book |
| Editing | `edit`, `write`, `patch`… | hammering, sparks on each strike |
| Shell | `bash` / shell | typing at a glowing terminal |
| Browsing | `webfetch`, `websearch` | a raven circles overhead |
| Planning | `todowrite` | writing on a floating checklist |
| Skill | `skill` | casting inside a magic circle |
| Summoning | `task` | a portal opens and an **apprentice** steps through |
| Tidying memory | compaction | sweeping motion |
| Needs approval | permission asked | raised hand |

Agents are highlighted (ground ring, light beam, crest, glowing outline, nameplate with activity) so they stand apart from villagers. A subagent (a session with a parent) appears as a smaller apprentice joined to its parent by a glowing tether and dissolves when it finishes. After a few seconds on the same long-running activity an agent walks to a fitting landmark (blacksmith, chapel, watchtower, gate).

### Cost

Two figures are always shown side by side and never merged:

- **Reported**: the cost OpenCode reports for the session.
- **Estimated**: token counts multiplied by the model's price from OpenCode's model list (reasoning billed as output; each model's share of a session is priced separately). Models without a price are listed rather than silently estimated as zero.

The Δ between them is shown for live sessions (this realm), for today and for everything Gitkeep has tracked. Running totals come from OpenCode's session list (usage events only describe a single step, so they just trigger a refresh). Today/Tracked cover growth observed since Gitkeep started tracking a session, not history from before. The inspector rolls apprentice costs into their parent.

## Pull requests and deployments

Click **Stella, the choral star girl**, to open the pull-request panel. Alongside open reviews and your own PRs, **Closed** shows up to 50 recently closed PRs involving your GitHub account (authored, reviewed, assigned, mentioned, or commented on), closed within the last 30 days. The panel indicates when more results exist. Merged PRs and PRs closed without merging are distinguished; lifecycle details include creation, closure/merge, the merger, target branch, and merge commit when GitHub provides them.

Each closed PR has separate **dev**, **qa**, and **prd** stages with evidence and timestamps where available. Following Outbox’s approach, a stage is **Reached** only when a successful GitHub deployment contains the PR’s merge commit (the same commit or a descendant, verified with GitHub compare). This is a historical arrival, **not a guarantee that the current deployment still contains the PR**; a rollback does not erase it. Inactive deployments count only when a recorded successful status proves they ran. CI success alone never counts as deployment.

The tracker inspects up to 30 recent deployments per environment and uses a bounded, cached ancestry-check budget. Arrival timestamps are observed successful evidence, not necessarily the first-ever arrival. Known milestones are retained locally across restarts, bounded to 1,000 records. Unknown means deployment could not be verified (including missing permissions, merge commits, history, or deferred checks), not that it failed. PRs closed without merging are not applicable for merge-based deployment tracking. Deployment information is read-only and refreshes with the existing PR dashboard; opening the panel never triggers a deployment.

Authentication uses `GITHUB_TOKEN` when set, otherwise the authenticated `gh` CLI (`gh auth login`). Optional configuration:

- `GITKEEP_GH_ACCOUNT`: the GitHub CLI account to use.
- `GITKEEP_GH_ORGS`: comma-separated organization filters for PR searches.
- `GITKEEP_PR_INTERVAL_MS`: polling interval in milliseconds (default `60000`).
- `GITKEEP_PR_ENVIRONMENTS`: optional JSON repository-specific environment names, for example `'{"acme/service":{"dev":"development","qa":"staging","prd":"production"}}'`. Unspecified stages use `dev`, `qa`, and `prd`. Invalid mappings fail startup rather than silently checking the wrong environment.

Unlike Outbox’s full deployment tracker, this view does not derive stages from workflow-job names, backfill all older deployment pages, or retain an unlimited closed-PR archive. Repositories must publish GitHub Deployments for mapped environments. Missing deployment records mean **Unknown**, not success.

For private repositories, the token must be able to read PRs, deployments, and repository contents/commit comparisons (for example a classic token with `repo`, or equivalent fine-grained read permissions). GitHub permissions and rate limits can limit evidence. On refresh errors, the last loaded PRs stay visible with an error notice; they should not be treated as freshly verified data.

## The village

The scene is full-screen and every panel floats above it: **Agents** (left), **Chronicle** and the character **inspector** (right), and the **Village** dock (bottom). Each panel folds vertically down to its header bar (it keeps its width), and `H` hides all interface for an unobstructed view (the choice is remembered). Shortcuts: `H` hide/show interface, `1`–`9` follow an agent, `O` overview, `C` re-centre the camera on the village (also the crosshair button in the top bar), `F` follow, `N` day/night, `X` Christmas, `Esc` close.

Click a villager or agent and they turn to you, wave and say something about the repository (commit count, last commit, busiest file…) or about agent usage (tokens, cost, models, tools). With Christmas on, click Santa for a twirl and a shower of gifts. Agents are given unique names derived from their session, and the townhall chimney smokes.

How the world works:

- A navigation grid is built from the village model when it loads: ground height, water (the pond), buildings, props, tree trunks and the map edge. Everything that walks is confined to it, so nobody leaves the map, crosses water or sinks into the ground. Routes use A\* with path smoothing and prefer the stone paths.
- Movement has acceleration, limited turn rates, predictive avoidance and priorities (bear/dragon, guards and hunters, then agents, villagers, then animals). Idle characters step aside rather than being shoved, and anyone stuck re-plans.
- Cats hunt rats and pigeons; foxes hunt hares. A bear wanders in from the far edge; guards march out from the watchtower, surround it with swords and shields, and it retreats when its health runs out. The dragon arrives, circles and strafes (archers shoot at it), lands, fights, and takes off again. Everyone else flees; pigeons fly. Victims respawn after a short delay.
- Encounter buttons require an idle live realm (or demo mode). Sound is muted by default. When enabled, whimsical medieval music plays while the village is at peace and crossfades to epic battle music during a bear or dragon attack (or a failed run), returning to peace a few seconds after it ends. Tracks are CC0 files in `public/audio/music/`; see `public/audio/CREDITS.md`. Short interface cues are still synthesized with Web Audio.

### Day, night and Christmas

- **Day and night** run on a 25-minute loop (15 minutes of day, 10 of night, with ~40 s dusk and dawn fades). It follows simulation time, so the 2× and 4× speeds shorten it. The **Day/Night** button (or `N`) jumps to the other half. At night the sky darkens, stars and lanterns come out and the music softens. Villagers walk home and disappear, the cat, chickens, pigeons and rats go to roost (they return at dawn), and no bear or dragon will attack (a visit in progress ends at dusk, and the Bear and Dragon encounter buttons are disabled). Hares, the fox and owls roam, and three guards with torches patrol between the landmarks. OpenCode agents stay visible and keep working.
- **Christmas** (button or `X`, remembered) covers the village in snow with falling flakes, swaps the oak nearest the square for the Christmas tree, and sets out a snowman, a mailbox and a cut tree (solid to pathfinding). Santa wanders in now and then (jingle bells on arrival; also under **Encounters → Santa**), owls become snowy owls, and on snowy nights Santa's sleigh and four reindeer fly over with a "ho ho ho" (also **Encounters → Sleigh**).
- **Biscuit the farm dog** is a permanent resident. By day he follows villagers around; when a bear, the dragon or the fox comes near he runs out to a stand-off distance, faces it and barks (he can't be hurt). At night he sleeps near the guildhall, and wakes with a growl and a bark if the fox comes close.
- **Sound effects** are real recordings in `public/audio/sfx/` (jingle bells, "ho ho ho", dog bark, bear growl, dragon roar, cat meow, bird chirp, chicken cluck). Music and effects have separate volume sliders. Attributions are available in Settings > Attributions.

## Development

```sh
npm test                  # unit tests (navigation on the real village, steering, events, cost)
npm run build             # type-check and production build
npm run optimize:models   # rebuild public/models from assets/ (meshopt, ~84% smaller)
```

`assets/` holds the pristine source models; `public/models/` holds the compressed runtime copies. In development the page exposes `window.__gitkeep` with `debug()`, `advance(seconds)` and `focusDebug(id)` for inspecting and fast-forwarding the simulation.

## Scope

GitHub data is retrieved via the user's authenticated `gh` CLI. Issues and selected owner Projects are read live; only open issues from the selected repository can be dispatched. First-person POV, richer per-NPC schedules and robust persisted animation replay remain future work. Native notification delivery depends on macOS notification permissions and should be verified on the target system.
