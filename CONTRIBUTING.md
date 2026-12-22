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

- `src/`: React interface, local state and scene controllers.
- `src/scene/`: Three.js world, navigation, actors and quality controls.
- `server/`: local bridge, integrations, storage and provider adapters.
- `assets/` and `public/`: source and runtime models, audio and other assets.
- `test/`: Node tests; `scripts/`: build and smoke-test helpers.

Before adding an asset, verify its license allows redistribution in a public repository and a desktop app, and record attribution. Do not include real credentials or private content in tests.
