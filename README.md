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

Village configuration and chronicle metadata are stored in `~/.gitkeep/gitkeep.json` with user-only file permissions. Chronicle retention is unlimited until the file is deleted. Gitkeep stores timestamps, session IDs, neutral agent labels, states, and validated tool names; it does not persist issue bodies, prompts, arguments, event paths, reasoning, or tool output. Quest prompts and issue context are sent directly to OpenCode and are not stored by Gitkeep. Delete this file to clear locally stored Gitkeep history and configuration.

The bridge accepts loopback connections only and rejects cross-origin or unguarded mutation requests. GitHub is optional for session monitoring. Quest dispatch requires an explicit confirmation in the Quest Board, uses an existing worktree, and requires a separate acknowledgement for dirty worktrees. Permission responses include allow once, deny, and always allow (with an additional confirmation). Optional macOS notifications expose only the repository and neutral agent label.

## OpenCode integration

Gitkeep discovers the registered OpenCode V2 local service using `@opencode/client`. The user explicitly chooses **Discover / start OpenCode** in Setup if it is not already available. Stream failures trigger rediscovery, worktree session reconciliation, and resubscription; live events do not provide replay, so missing intervals cannot always be recovered.

For direct terminal work, choose a live realm and click **OpenCode CLI**. Gitkeep opens macOS Terminal at that repository with `opencode <repository-path>`; prompts started there use the shared service and appear in that realm as events arrive.

## Scope

The scene loads the supplied village kit and character/wildlife GLBs from `public/models/`, with primitive fallbacks if a model fails. Agents spawn at separate path positions around the main hall; residents and wildlife are distributed by habitat. Cats hunt rats and pigeons; foxes hunt hares and sometimes chickens. Chickens and the village cat remain fixtures, while prey respawns after a capture. A bear wanders through the village; defenders engage it while everyone else flees. The dragon circles overhead, lands, wanders, then takes off; even defenders and animals flee, and victims respawn after a short delay. Encounter buttons require an idle live realm (or demo mode). The windmill rotates, GLB animation clips are staggered, and the interface uses Lato/MedievalSharp with a persisted dark/light toggle. Web Audio provides synthesized ambient sound and cues, muted by default.

GitHub data is retrieved via the user's authenticated `gh` CLI. Issues and selected owner Projects are read live; only open issues from the selected repository can be dispatched. First-person POV, richer per-NPC schedules, pricing estimates, and robust persisted animation replay remain future work. Native notification delivery depends on macOS notification permissions and should be verified on the target system.
