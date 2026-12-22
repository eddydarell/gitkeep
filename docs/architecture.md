# Architecture map

GitKeep is a local-first desktop/browser workspace. The browser UI talks to a loopback-only bridge; provider polling and live agent monitoring are enabled only in live mode.

```mermaid
flowchart LR
  Person[User] --> UI[React UI]
  UI -->|HTTP /api| Bridge[Express bridge<br/>127.0.0.1:4174]
  Bridge -->|SSE events| UI
  UI --> Scene[Three.js village]
  UI --> BrowserState[Browser-local preferences]
  Bridge --> Store[~/.gitkeep/gitkeep.json]
  Bridge --> IntegrationStore[~/.gitkeep/integrations.json]
  Bridge --> Secrets[Keychain or owner-only fallback]
  Bridge --> McpConfig[~/.gitkeep/mcp.json]
  Bridge --> Git[Local Git repositories]
  Bridge --> OpenCode[OpenCode local service]
  Bridge --> GitHub[GitHub API / gh CLI]
  Bridge --> Connectors[Optional MCP services]
  Bridge --> Calendar[Google / Microsoft mail & calendar]
  Bridge --> Spotify[Spotify API]
  Assets[Bundled models and audio] --> Scene
  Mode{Workspace mode} -. demo .-> Fixtures[Fictional local fixtures]
  Mode -. live .-> Bridge
```

## Boundaries

- `src/App.tsx` composes the interface; `src/use*.ts` hooks manage browser-side API, event and preference state.
- `src/scene/` owns Three.js rendering, actors, navigation and simulation. Work panels remain usable with the scene disabled.
- `server/index.ts` owns the loopback HTTP/SSE bridge, mode transitions and top-level routes. Provider-specific code lives under `server/`.
- `server/store.ts` and the integration stores persist local metadata. OAuth secrets use the OS Keychain where available and a user-only file fallback otherwise.
- Demo mode uses fictional client fixtures and server-side route guards; it does not start account-backed pollers. `GITKEEP_OFFLINE_DEMO=1` prevents switching to live mode for that process.
- `test/` contains unit/integration tests. `scripts/smoke-demo.mjs` starts an isolated offline bridge with temporary user data.

See `README.md` for setup, data retention, permissions and integration details.
