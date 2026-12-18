# Mapping Canvas

Mapping Canvas is a static React and TypeScript workspace for building maps on a canvas. The current MVP slice supports label placement, selection, movement, property editing, deletion, and undo/redo; other object types and full project workflows are being added in later milestones.

## Run

```sh
npm install
npm run dev
```

## Verify

```sh
npm test
npm run lint
npm run build
npx playwright install chromium firefox
npm run test:e2e
npm run test:e2e:brave
```

The E2E matrix includes Brave when it is installed in a common system location. If auto-detection does not find it, set `BRAVE_EXECUTABLE_PATH` to the browser executable before running the tests.

## Architecture

- `src/app`: workspace shell and panels.
- `src/editor`: versioned project document, validation, and editor commands. This layer has no React or Konva dependency.
- `src/canvas`: Konva rendering surface, kept separate from document state.
- `src/assets`: in-memory image asset storage boundary.
- `src/project-file`: ZIP archive read/write and project validation.

The initial document has one visible layer, project style defaults, an asset manifest, and an optional scale calibration. The ZIP service currently round-trips the JSON document. WebP import/export, the remaining object types, and full layer/property workflows remain to be implemented against `project.md` and `technical-architecture.md`.