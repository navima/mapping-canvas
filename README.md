# Mapping Canvas

Mapping Canvas is a static React and TypeScript workspace for building maps on a canvas. This starter establishes the application boundaries and a small, runnable workspace; the editing tools and full project workflows are added in later milestones.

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
npx playwright install chromium
npm run test:e2e
```

## Architecture

- `src/app`: workspace shell and panels.
- `src/editor`: versioned project document, validation, and editor commands. This layer has no React or Konva dependency.
- `src/canvas`: Konva rendering surface, kept separate from document state.
- `src/assets`: in-memory image asset storage boundary.
- `src/project-file`: ZIP archive read/write and project validation.

The initial document has one visible layer, project style defaults, an asset manifest, and an optional scale calibration. The ZIP service currently round-trips the JSON document; WebP import/export, editing interactions, history, and full layer/property workflows remain to be implemented against `project.md` and `technical-architecture.md`.