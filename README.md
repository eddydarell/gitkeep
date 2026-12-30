# Gitkeep

A local-first medieval village for observing OpenCode agents, browsing GitHub Issues/Projects, and dispatching confirmed quests into existing worktrees.

## Run locally

Requirements: Node.js 20.9+ and Git. Node.js 22 and npm are used in CI. OpenCode and GitHub CLI are optional; demo mode works without them.

```sh
npm ci
npm run dev
```

Open <http://127.0.0.1:5175>. The bridge binds only to `127.0.0.1:4174`. To build and serve the production app:

```sh
npm run build
NODE_ENV=production npm start
```

New installations start in the fictional demo village. Select a real repository from the realm menu to enter live mode; selecting the demo village pauses GitHub, work-connector, mail/calendar, Spotify, and agent monitoring. The selected mode is saved locally. **Settings → General → Demo workspace** resets the demo fixtures and returns to offline mode. Integration credentials and preferences can still be configured in Settings, but account connections and polling resume only in live mode.

![GitKeep's fictional demo village with the agent, Chronicle and work panels open](docs/screenshots/demo-village.png)

To force a process to remain offline even when its saved mode is live, set `GITKEEP_OFFLINE_DEMO=1` before starting it:

```sh
GITKEEP_OFFLINE_DEMO=1 npm start
```

In PowerShell, use `$env:GITKEEP_OFFLINE_DEMO = "1"; npm start`. This option rejects attempts to switch to live mode until the variable is removed.

Use **Cmd+K** (macOS) or **Ctrl+K** to search available village commands. The search button in the top bar opens the same palette.

**Today** in the top bar brings together your agent, PR, work and calendar summaries. You can keep three priorities per realm there; they are stored in this browser's local storage, are not synced or sent to agents, and remain until edited or browser data is cleared. Demo summaries use sample data. Integration timestamps and errors indicate when information may be incomplete.

### macOS desktop app

The local desktop build requires Node.js 20.9+, Rust/Cargo and the macOS Tauri prerequisites (including Xcode Command Line Tools). Build on the Mac architecture you intend to run on:

```sh
npm install
npm run desktop:build
```

The unsigned app is written to `src-tauri/target/release/bundle/macos/Gitkeep.app`. It bundles the current Node executable, the server and the built web assets; a separate Node installation is not needed to run it. `npm run desktop:dev` builds and launches the desktop development version. A desktop build is not signed or notarized for distribution.

The app starts its own loopback server and stops it when the window closes. If a compatible Gitkeep server is already listening on port 4174 and serving the built app, it reuses that server and leaves it running. An incompatible service on that port is never stopped; the app displays an error instead. Restart an older Gitkeep server after `npm run build` if it does not provide the desktop health check.

### Performance and power

Under **Settings → Village → Village performance**, choose Auto, Balanced, Performance or Battery Saver. The selection is saved locally. Auto uses up to 60 FPS on AC power and 30 FPS on battery. When power status is unavailable, including in browsers without the Battery Status API or with an ambiguous full-and-charging default, Auto uses Balanced (30 FPS). The macOS desktop app checks its power source through a native bridge; manual profiles work in either version. Sustained missed frames gradually reduce rendering resolution and shadows; recovery is slower to prevent frequent switching. Hidden tabs and minimized windows pause scene rendering and simulation while monitoring and timers remain active, subject to the browser or operating system suspending background tabs. Turn off **3D village** in the same settings to use the work panels without rendering; the panels also remain available if WebGL fails.

The Pomodoro clock does not schedule updates when there is no session; paused sessions check for agent changes every 20 seconds. Running sessions update the clock four times per second and reconcile elapsed time when the page becomes visible.

For repeatable measurements, compare the same viewport, realm and quality profile after the scene has loaded: idle, working agents, an encounter, and a hidden or minimized window. Record CPU, GPU and memory in Activity Monitor, startup time, and frame rate before and after changes. In a development browser console, `window.__gitkeep.debug().performance` reports the rolling five-second frame rate, frame-interval median/p95, CPU-side render-time median/p95, latest CPU frame time, sample count, pixel ratio, shadow state, draw calls and triangles. It does not measure CPU utilization or GPU time. No performance measurements are transmitted.

For village layout work in development, `window.__gitkeep.navMapSvg()` returns an SVG snapshot of walkable and blocked cells, paths, water, landmarks, planned unlock plots, current actors, camera position and simulation bounds. Copy the returned text to an `.svg` file to inspect it. It does not record traffic history or show the camera frustum; dynamic seasonal blockers appear as blocked cells. The map is generated only when requested and contains no agent names.

## Data and privacy

Village configuration, PR seen marks, work-item seen revisions and chronicle data are stored in `~/.gitkeep/gitkeep.json` with user-only file permissions. Seen marks are shared by the desktop and browser on the same local bridge. Chronicle history is kept indefinitely by default; **Settings → General → Privacy & history** can disable saving new prompt/reply/thinking/tool text, automatically delete entries older than 30, 90 or 365 days, or permanently clear the Chronicle. Shortening retention deletes older entries immediately and cannot be undone. Disabling content storage affects new entries only; existing text remains until it expires or you clear the history. Gitkeep stores timestamps, session IDs, neutral agent labels, states and validated tool names. When content storage is enabled, supported harnesses may also keep bounded prompts, assistant replies and thinking text (including subagents), tool inputs, shell commands and tool outputs, up to 12,000 characters per Chronicle detail. Credential-like values, common API-key formats and private-key blocks are redacted before storage, but redaction is best-effort and cannot detect every secret; prompts and thinking may contain sensitive information, so review details before sharing them. For cost tracking Gitkeep stores, per session, token counts, the model identifier and cost figures (USD), plus per-day totals. For PR deployments it also stores a bounded, account-scoped set of reached milestones (repository/PR identifiers, merge/deployed commits, environment, evidence link and timestamp), so known arrivals survive restarts and rollbacks. Issue bodies and PR titles/bodies are not collected by GitHub polling; if included in prompts or agent output, they may appear in the Chronicle. Separately, new OpenCode failure graves can store the last prompt, up to three assistant text excerpts, and the reported error in the browser's local storage. These excerpts may contain sensitive information. They are bounded, are not added to the chronicle, and are removed along with the grave when it is cleared or expires in the village. Failure excerpts are temporarily held in bridge memory for up to 24 hours. Delete this file to clear locally stored Gitkeep history and configuration.

MCP connectors (see below) store which connectors you switched on or off, the keys and revisions of previously hidden work items, and seen revisions and timestamps. Titles, descriptions, messages and any other content read from a connected service are held in memory only and never written to disk, the Chronicle, logs or notifications.

Mail and calendar integrations keep account metadata (provider, email address, display name, calendar names and ids, on/off choices, poll interval and quiet hours) and only seen item ids and timestamps in `~/.gitkeep/integrations.json` (owner-only). OAuth client credentials, access tokens and refresh tokens are stored locally in the macOS Keychain (service `dev.gitkeep.integrations`) through the built-in `security` tool, with an owner-only `~/.gitkeep/integrations-secrets.json` fallback when Keychain is unavailable or outside macOS. Mail senders, subjects, snippets, event titles and locations are held in memory only and are never written to disk, the Chronicle, logs or native notifications. Syncing is read-only: Gitkeep never marks messages read, sends or edits mail, or changes or deletes calendar events. Disconnecting an account deletes its local tokens and seen ids.

The bridge accepts loopback connections only and rejects cross-origin or unguarded mutation requests. GitHub is optional for session monitoring. Quest dispatch requires an explicit confirmation in the Quest Board, uses an existing worktree, and requires a separate acknowledgement for dirty worktrees. Permission responses include allow once, deny, and always allow (with an additional confirmation). Optional macOS notifications expose only the repository and neutral agent label.

## OpenCode integration

Gitkeep discovers the registered OpenCode V2 local service using `@opencode/client`. The user explicitly chooses **Discover / start OpenCode** in Settings if it is not already available. Stream failures trigger rediscovery, worktree session reconciliation, and resubscription; live events do not provide replay, so missing intervals cannot always be recovered.

For direct terminal work, choose a live realm and click **CLI**. Gitkeep opens macOS Terminal at that repository with `opencode <repository-path>`; prompts started there use the shared service and appear in that realm as events arrive.

Turn on **Universal** beside the realm selector to show active and idle agents from all enabled, supported harnesses in the current village, including the demo village. Their nameplates, agent rows and inspectors identify their registered realm; sessions outside registered realms say **Unknown realm**. Agents visiting from another or unknown realm randomly appear as a time traveler, tourist, jogger or teenager. They pace, look around and occasionally ask where they are, then disappear through a time portal when they leave. Completed agents still leave the scene. The Chronicle and live cost totals cover all realms, and a Pomodoro records visible agents while remaining associated with the selected realm. Repository tools remain scoped to the selected realm. The switch is remembered across restarts. Unknown-realm activity and usage are saved using the same local-only, minimal-data rules as other sessions; disabling Universal stops collecting new unknown-realm activity but does not erase previously saved history.

### What agents are seen doing

Ordinary event processing reads only event types and validated tool names. On an OpenCode failure, Gitkeep also reads the reported error and fetches bounded user and assistant text excerpts for the associated grave; tool arguments, reasoning, and tool output are not retained.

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

Click **Stella, the choral star girl**, to open the pull-request panel. Alongside review requests and your own PRs, it includes PRs mentioning you. **Closed** shows up to 50 recently closed PRs involving your GitHub account, plus your merged PRs retained until production and for 30 days afterward to watch for rollbacks. The panel indicates capped or incomplete results. Merged PRs and PRs closed without merging are distinguished; lifecycle details include creation, closure/merge, the merger, target branch, and merge commit when GitHub provides them.

Each closed PR has separate **dev**, **qa**, and **prd** stages with evidence and timestamps where available. Following Outbox’s approach, a stage is **Reached** only when a successful GitHub deployment contains the PR’s merge commit (the same commit or a descendant, verified with GitHub compare). This is a historical arrival, **not a guarantee that the current deployment still contains the PR**; a rollback does not erase it. **Reported live** separately checks the newest successful GitHub deployment record. This is an inference from the record, not a runtime verification; incomplete evidence is reported as unknown. Inactive deployments count only when a recorded successful status proves they ran. CI success alone never counts as deployment.

Under **Repository scope → Deployment environments**, Gitkeep can suggest GitHub environment names and lets you confirm a mapping per repository and account. Suggestions are never applied until confirmed. Azure DevOps deployment sources and workflow-job stages are not yet supported.

The tracker inspects up to 30 recent deployments per environment and uses a bounded, cached ancestry-check budget. Arrival timestamps are observed successful evidence, not necessarily the first-ever arrival. Known milestones are retained locally across restarts, bounded to 1,000 records. Unknown means deployment could not be verified (including missing permissions, merge commits, history, or deferred checks), not that it failed. PRs closed without merging are not applicable for merge-based deployment tracking. Deployment information is read-only and refreshes with the existing PR dashboard; opening the panel never triggers a deployment.

Use **Repository scope** in the PR panel to monitor all repositories or choose specific ones. GitHub searches accessible PRs first; filtering happens locally before deployment checks and activity tracking. The picker lists repositories found in recent PRs, and other `owner/repository` names can be added manually.

The first successful connection is a quiet baseline. Later observed comments and selected timeline changes on your PRs, mentions on others' PRs, review requests, CI failures and deployment transitions make the affected PR unseen again. Your own identifiable comments and changes are ignored. Recent comment and timeline history is bounded; the panel warns when it is incomplete. Seen marks and minimal hashed event IDs/revision metadata stay on the local bridge, so the browser and desktop share them. Opening a PR on GitHub marks the displayed revision seen; a newer revision cannot be acknowledged accidentally.

Authentication uses `GITHUB_TOKEN` when set, otherwise the authenticated `gh` CLI (`gh auth login`). Optional configuration:

- `GITKEEP_GH_ACCOUNT`: the GitHub CLI account to use.
- `GITKEEP_GH_ORGS`: comma-separated organization filters for PR searches.
- `GITKEEP_PR_INTERVAL_MS`: polling interval in milliseconds (default `60000`).
- `GITKEEP_PR_ENVIRONMENTS`: optional JSON repository-specific environment names, for example `'{"acme/service":{"dev":"development","qa":"staging","prd":"production"}}'`. Unspecified stages use `dev`, `qa`, and `prd`. Invalid mappings fail startup rather than silently checking the wrong environment.

Unlike Outbox’s full deployment tracker, this view does not derive stages from workflow-job names, backfill all older deployment pages, or retain an unlimited closed-PR archive. Repositories must publish GitHub Deployments for mapped environments. Missing deployment records mean **Unknown**, not success.

For private repositories, the token must be able to read PRs, deployments, and repository contents/commit comparisons (for example a classic token with `repo`, or equivalent fine-grained read permissions). GitHub permissions and rate limits can limit evidence. On refresh errors, the last loaded PRs stay visible with an error notice; they should not be treated as freshly verified data.

## The village

Open **Settings** for village, Pomodoro, audio, integration and general preferences. **Village → Peaceful mode** stops scheduled and manually triggered bear, dragon, wolf and raider attacks, and immediately ends an encounter already in progress. Friendly wildlife and natural animal behavior continue. This preference is saved in the current browser or desktop webview and applies to all realms. Pomodoro defaults are saved separately and affect new sessions, not an active one. Work integrations are configured in `~/.gitkeep/mcp.json`; Settings provides setup guidance and lets you manage configured connectors without allowing a web request to define local commands.

The scene is full-screen and every panel floats above it: **Agents** (left), **Chronicle** and the character **inspector** (right), and the **Village** dock (bottom). Each panel folds vertically down to its header bar (it keeps its width), and `H` hides all interface for an unobstructed view (the choice is remembered). Shortcuts: `H` hide/show interface, `1`–`9` follow an agent, `O` overview, `C` re-centre the camera on the village (also the crosshair button in the top bar), `F` fullscreen, `M` mute, `N` day/night, `X` Christmas, `Esc` close.

Click a villager or agent and they turn to you, wave and say something about the repository (commit count, last commit, busiest file…) or about agent usage (tokens, cost, models, tools). With Christmas on, click Santa for a twirl and a shower of gifts. Agents are given unique names derived from their session, and the townhall chimney smokes.

How the world works:

- A navigation grid is built from the village model when it loads: ground height, water (the pond), buildings, props, tree trunks and the map edge. Everything that walks is confined to it, so nobody leaves the map, crosses water or sinks into the ground. Routes use A\* with path smoothing and prefer the stone paths.
- Movement has acceleration, limited turn rates, predictive avoidance and priorities (bear/dragon, guards and hunters, then agents, villagers, then animals). Idle characters step aside rather than being shoved, and anyone stuck re-plans.
- Cats hunt rats and pigeons; foxes hunt hares. A bear wanders in from the far edge; guards march out from the watchtower, surround it with swords and shields, and it retreats when its health runs out. The dragon arrives, circles and strafes (archers shoot at it), lands, fights, and takes off again. Everyone else flees; pigeons fly. Victims respawn after a short delay.
- Encounter buttons require an idle live realm (or demo mode). Sound is muted by default. When enabled, whimsical medieval music plays while the village is at peace and crossfades to epic battle music during a bear or dragon attack (or a failed run), returning to peace a few seconds after it ends. Tracks are CC0 files in `public/audio/music/`; see `public/audio/CREDITS.md`. Short interface cues are still synthesized with Web Audio.

### Day, night and Christmas

- **Day and night** run on a 25-minute loop (15 minutes of day, 10 of night, with ~40 s dusk and dawn fades). It follows simulation time, so the 2× and 4× speeds shorten it. The **Day/Night** button (or `N`) jumps to the other half. At night the sky darkens, stars and lanterns come out and the music softens. Villagers walk home and disappear, the cat, chickens, pigeons and rats go to roost (they return at dawn), and no bear or dragon will attack (a visit in progress ends at dusk, and the Bear and Dragon encounter buttons are disabled). Hares, the fox and owls roam, and three guards with torches patrol between the landmarks. If a wolf pack attacks, those guards join the fight (dryad hunters and an elf mage in the rain) instead of walking on, village guards are only added when the watch isn't enough, and the survivors go back to their patrol afterwards. OpenCode agents stay visible and keep working.
- **Christmas** (button or `X`, remembered) covers the village in snow with falling flakes, swaps the oak nearest the square for the Christmas tree, and sets out a snowman, a mailbox and a cut tree (solid to pathfinding). Santa wanders in now and then (jingle bells on arrival; also under **Encounters → Santa**), owls become snowy owls, and on snowy nights Santa's sleigh and four reindeer fly over with a "ho ho ho" (also **Encounters → Sleigh**).
- **Gravestones** mark failed agent runs by the chapel. Click one to read a summary of the run: who failed, on which branch and in which tool, the model and harness, tokens and cost, and the last recorded steps. For new OpenCode failures, the stone also records the last prompt, up to three recent assistant text excerpts, and any reported error, when available. These potentially sensitive excerpts are kept in local browser storage; older graves and other harnesses may not have them. A stone fades away 24 hours after the failure (up to eight stand at once, and the oldest is replaced first).
- **Git history** (click the willow) opens fully drawn, and its Replay button regrows the tree from the oldest commit: the trunk climbs, each node pops with a ring and its commit text sprouts beside it (with pause, skip and speed controls). It also picks up new commits while it is open. Click any commit for its message, parents, refs and changed files, and click a file to read its diff.
- **Biscuit the farm dog** is a permanent resident. By day he follows villagers around; when a bear, the dragon or the fox comes near he runs out to a stand-off distance, faces it and barks (he can't be hurt). At night he sleeps near the guildhall, and wakes with a growl and a bark if the fox comes close.
- **Sound effects** are real recordings in `public/audio/sfx/` (jingle bells, "ho ho ho", dog bark, bear growl, dragon roar, cat meow, bird chirp, chicken cluck). Music and effects have separate volume sliders. Attributions are available in Settings > Attributions.

## Pomodoro timer

The clock above the **Agents** panel (or `P`) opens the Pomodoro panel: **Timer**, **Calendar**, **History**, **Reports** and **Audio**.

- **Sessions** have a name, a type (work, study, reading, writing, planning, other), an optional goal and presets (Work and Study 25/5/15, Reading 45/10/30, Writing 50/10/20) that can be edited and saved as templates. Phases can start automatically or wait for you. The timer uses timestamps, so it stays accurate in a background tab and survives a reload. If the machine slept through a phase, the next one waits for you instead of banking the time.
- **In the village** a small clock floats above the church showing the phase and time left. Click it to open the full clock with pause, skip and the music controls. Chronos, the timekeeper elder, walks into the square, rings the bell and announces each phase change, then leaves shortly after the session ends. The tab title shows the time left, and desktop notifications are optional.
- **Cinematic view** (`V`, or the film button in the top bar) hides the interface and lets the camera drift round the village, sometimes following a villager or agent and sometimes holding an angle on a landmark. It starts automatically with a session (switchable in the setup form), cuts to Chronos at each announcement, and ends when you drag or scroll the view, press `Esc` or `V`, or shortly after the session finishes. `Shift+P` starts a session with your last settings, or pauses and resumes the running one.
- **What counts:** only focus phases that ran to the end count toward reports and trophies. Pausing is free; skipping or ending early saves the session as *interrupted*.
- **Agents:** when a session starts, the coding agents at work in the realm are recorded (name, role, harness, model and session id, never prompts or output), and agents that join later are added. Reports show focus time per agent.
- **Data** lives in `~/.gitkeep/pomodoro.json`. Reports cover a day, week or month and export to CSV.
- **Audio** has separate switches for the village music and the Pomodoro music. Bells, chimes, the timekeeper, the choral girl and agent sounds are effects and stay on either way. Pomodoro music plays shuffled tracks from `~/.gitkeep/focus-music` (or any folder you choose) while a focus phase runs, or paste a YouTube link: it starts playing in the background as the session starts and pauses during breaks. Spotify links are embedded, but Spotify needs you to press play.
- **Trophies:** a *Focus* category (First Bell, Deep Focus, Unbroken Rhythm, Chronicler, Party Focus, Village Keeper).

## Spotify and the lyre

A lyre stands beside the town hall. Click it to open Spotify: play songs in the village itself (a "Gitkeep Village" device made with the [Web Playback SDK](https://developer.spotify.com/documentation/web-playback-sdk/tutorials/getting-started)), or control any other Spotify device on your account. While music plays, notes float up from the lyre and the village's own background music pauses.

Copy `.env.example` to `.env` (git-ignored) and fill in your Spotify app's credentials:

```
SPOTIFY_CLIENT_ID=...
SPOTIFY_CLIENT_SECRET=...
```

In the app's dashboard settings add the Redirect URI the panel shows (with `npm run dev` it is `http://127.0.0.1:5175/api/spotify/callback`; override with `SPOTIFY_REDIRECT_URI`). Then click the lyre and "Log in with Spotify". This is the [Authorization Code flow](https://developer.spotify.com/documentation/web-playback-sdk/howtos/web-app-player): the server keeps the refresh token in `~/.gitkeep/spotify.json` (owner-only) and renews the access token itself, so you log in once. Playing in the village needs Premium. The raw token is handed only to the village page, for the player.

While Spotify plays, **Pythia**, an oracle priestess, appears beside the lyre. She sings and dances now and then. In **Settings → Audio**, you can enable Spotify lyrics (off by default) and choose random fetching every 5–10 minutes or 2–5 minutes while music plays. For songs with lyrics a speech bubble shows them a stanza at a time, following the song. When the village is attacked she cries out and runs for the chapel, and comes back when it is safe. Click her to see the album of the song she is singing. Lyrics come from [LRCLIB](https://lrclib.net), a free lyrics database: the server sends it only the song title, artist, album and length, and caches the answers. Songs it does not know simply have no bubbles.

In the Pomodoro **Audio** tab, choose the **Spotify account** source to play Spotify during focus rounds (pausing for breaks unless music is kept on). Paste a playlist, album or song link to start with, or leave it empty to carry on with whatever you last played. A small player with the cover, title and controls appears on the floating clock. Pausing it by hand keeps it paused through later rounds until you press play again or start a new session.

## MCP connectors

Gitkeep can read from other services through MCP servers and gather what needs you into one **Work board** (the **Work** button in the top bar; the "Awaiting you" stat also mentions it). The bridge is itself the MCP client, so connectors work whether or not an agent is running, and they are read-only: each adapter has a fixed list of read tools and the connection refuses any other tool, even if `mcp.json` asks for one.

The Azure DevOps adapter reads work items assigned to you, created by you or followed by you when the MCP server supports WIQL. Without an explicit project it discovers accessible projects; choose projects in the Work board's Connectors tab or set `options.project` to limit the scope. Legacy MCP servers fall back to assigned items and report partial coverage. Kubernetes, Azure and Slack adapters are planned and use the same pieces.

Servers are defined in `~/.gitkeep/mcp.json`, and only there. The interface can switch a connector on or off but can never add or change a command. The file is ignored unless you own it and nobody else can write to it (`chmod 600 ~/.gitkeep/mcp.json`).

```json
{
  "servers": {
    "azure-devops": {
      "adapter": "azure-devops",
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@azure-devops/mcp", "your-organization"],
      "env": { "AZURE_DEVOPS_PAT": "${AZURE_DEVOPS_PAT}" },
      "pollSeconds": 60,
      "options": { "organization": "your-organization", "project": "Your Project" }
    }
  }
}
```

- `type` is `stdio` (a local command) or `http` (an `https` URL; plain `http` only for localhost). `allowTools` can only narrow what an adapter may call.
- Write `${NAME}` instead of a secret and set that environment variable; a missing variable skips the connector and says why.
- Each connector shows whether it is connected, partial, not checked recently, disconnected, permission denied or rate limited. Items from a connector that has not been confirmed recently stay visible but greyed out and are not counted. Father Aldric announces connection failures and recoveries.
- Work items can be marked seen or unseen; opening one at its source marks the displayed revision seen. Seen items stay visible at the bottom, and the first successful connection establishes a baseline. With the current Azure DevOps tools, revisions are checked for comment-count, status and assignee changes and attributed to the signed-in user before announcing. A bounded number of missed revisions can be replayed. If a gap exceeds the budget or attribution is unavailable, the connector reports incomplete history instead of guessing; open and mark the ticket reviewed to acknowledge the gap. A reassigned item stays visible until acknowledged. Legacy servers fall back to a general changed-date revision and may include your own changes.
- The demo village shows sample data. The Azure DevOps adapter supports the legacy `wit_my_work_items` / `wit_get_work_items_batch_by_ids` tools and the current read-only `wit_work_item` and `wit_query` actions. Project discovery requires `core_list_projects`. If these are unavailable, the connector reports partial coverage or an error on the Connectors tab.

## Mail and calendar

Connect Gmail, Google Calendar, Outlook Mail and Outlook Calendar in **Settings → Integrations → Mail & calendar**. Each provider uses your own OAuth app registration (Google Cloud OAuth client and/or Microsoft Entra app registration): paste the client ID and optional client secret in Settings, add the redirect URI shown there, then click **Connect account** and approve the read-only consent once. Multiple accounts per provider are supported; each account can be paused, synced, disconnected, limited to mail or calendar, given its own poll interval (at least one minute) and given its own selected calendars. Redirect URIs are `http://127.0.0.1:4174/api/integrations/<provider>/callback` in production or the matching `http://127.0.0.1:5175/...` address while using the Vite dev server.

Google uses PKCE with `gmail.readonly`, `calendar.readonly`, `openid`, `email` and `profile`; its OAuth consent screen can stay in Testing mode for personal use, but Google expires refresh tokens after 7 days for Testing apps, so publish the app for long-lived connections. Microsoft uses PKCE with delegated Graph `Mail.Read`, `Calendars.Read`, `User.Read` and `offline_access`; a Web redirect URI uses a client secret, while a public client can use PKCE without one. All tokens stay on this Mac in the Keychain or the owner-only fallback file and are renewed automatically; see **Data and privacy** above for exactly what is stored.

Wren, the village herald, is a permanent resident with her own character slot (**Village → Characters → Herald / postmaster**). On the first successful sync each account's existing unread inbox mail and upcoming events become a silent baseline. After that Wren announces new mail as one short summary per poll and announces new calendar events when they appear within the next 7 days, plus one reminder 10 minutes before timed events start. All-day events are announced when they appear; declined and cancelled events are skipped. Wren stays in the village day and night; announcements can be held during local quiet hours (default 22:00–07:00), then spoken when quiet hours end. Connection failures and recoveries are announced once. Click Wren to open the read-only mail and calendar panel backed by in-memory data; the demo village shows clearly labelled sample notices there.

## Development

```sh
npm test                  # unit tests (navigation on the real village, steering, events, cost)
npm run build             # type-check and production build
npm run optimize:models   # rebuild public/models from assets/ (meshopt, ~84% smaller)
```

`assets/` holds the pristine source models; `public/models/` holds the compressed runtime copies. In development the page exposes `window.__gitkeep` with `debug()`, `advance(seconds)` and `focusDebug(id)` for inspecting and fast-forwarding the simulation.

## Scope

GitHub data is retrieved via the user's authenticated `gh` CLI. Issues and selected owner Projects are read live; only open issues from the selected repository can be dispatched. First-person POV, richer per-NPC schedules and robust persisted animation replay remain future work. Native notification delivery depends on macOS notification permissions and should be verified on the target system.
