# Contributing

GitKeep is a local-first app. Start with the browser and demo village; OpenCode, GitHub CLI, Spotify and other integrations are optional.

## Setup

Install Git and Node.js 22, then:

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:5175`. The local bridge uses port 4174; stop the other service or change the configuration if either port is occupied. No `.env` is needed for the demo. See `README.md` for optional integrations and desktop requirements.

npm and `package-lock.json` are the CI-tested installation path. Do not commit credentials, personal repository paths or generated user data. Settings and local history are stored outside the checkout; see the README's privacy section before sharing screenshots or logs.

## Verify

```sh
npm test
npm run build
npm run test:smoke
```

The smoke test starts the built web app and bridge with a temporary home and empty configuration. It needs no connected accounts. CI runs these commands on Linux, macOS and Windows; a desktop bundle is currently documented only for macOS.

For rendering changes, record the viewport, quality profile, startup time, FPS, draw calls, triangles and memory before and after using the same scene. Check hidden-window behavior, keyboard navigation, reduced-motion preferences and low-power settings. See the performance section of `README.md` and `TASKS.md` for scenarios.

## Architecture

- See [`docs/architecture.md`](docs/architecture.md) for a component and data-flow map.
- `src/`: React interface, local state and scene controllers.
- `src/scene/`: Three.js world, navigation, actors and quality controls.
- `server/`: local bridge, integrations, storage and provider adapters.
- `assets/` and `public/`: source and runtime models, audio and other assets.
- `test/`: Node tests; `scripts/`: build and smoke-test helpers.

Use the [bug report](.github/ISSUE_TEMPLATE/bug_report.md) or [feature request](.github/ISSUE_TEMPLATE/feature_request.md) form when opening an issue. Pull requests use the checklist in `.github/PULL_REQUEST_TEMPLATE.md`.

For a security concern, follow the private reporting instructions in [`SECURITY.md`](SECURITY.md); do not open a public issue with exploit details.

Before adding an asset, verify its license allows redistribution in a public repository and a desktop app, and record attribution in [`assets/ASSET_MANIFEST.md`](assets/ASSET_MANIFEST.md). Do not include real credentials or private content in tests. `.env.example` contains placeholders only; keep real values in ignored local configuration or the process environment.
