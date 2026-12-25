# Mapping Canvas

Mapping Canvas is a static React and TypeScript workspace for building maps on a canvas. The current MVP supports label editing, PNG/JPEG/WebP drag-and-drop as lossless WebP assets, image selection and transforms, measurement, scale, canvas navigation, and undo/redo. Area/path drawing and the full project open/save UI remain future work.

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

## Local Persistence

The current project and its imported images and fonts are automatically stored in this browser and restored after a refresh. Undo history and the current selection are not restored. Browser storage can be cleared or limited, and different browsers or devices do not share it. Use Save project to download a `.maproj` backup. The unsaved changes indicator shows when the project differs from the last downloaded or opened file; browser autosave does not clear it. If multiple tabs edit the app, the latest local save wins.

Select an image and choose Paint image mask to hide or restore parts of it. The image properties provide circular and square brushes, size, hardness, and a Clear mask action. Masks are non-destructive, saved with the project, and each completed stroke is undoable.

Labels can display a built-in point-of-interest icon or a custom icon. Add PNG, JPEG, or WebP icons under Project Settings, then select one in a label's properties. Icons are centered on the label position, or on its leader endpoint when a leader line is enabled. Custom icons are stored in the project and can be reused by multiple labels.

Object descriptions support links such as `[[Harbor]]`. Links are matched case-insensitively to displayed object names and update when their target is renamed; if names are duplicated, the first object in the object list is the target.

## Deployment

Pushes to `master` build and deploy the app to GitHub Pages using GitHub Actions. The workflow can also be run manually from the Actions tab.

## PWA

Production builds include an installable web app manifest and an offline service worker. The app shell and bundled assets are cached for offline use; project data remains in browser local storage.

## Architecture

- `src/app`: workspace shell and panels.
- `src/editor`: versioned project document, validation, and editor commands. This layer has no React or Konva dependency.
- `src/canvas`: Konva rendering surface, kept separate from document state.
- `src/assets`: in-memory image asset storage boundary.
- `src/project-file`: ZIP archive read/write, browser-local persistence, and project validation.

The initial document has one visible layer, project style defaults, an asset manifest, and an optional scale. Fonts can be added under Project Settings and selected on any label. Project archives store JSON separately from referenced WebP images and imported font bytes. Continue implementation against `project.md` and `technical-architecture.md`.

The built-in papyrus texture is adapted from [ambientCG Paper005](https://ambientcg.com/view?id=Paper005), released under CC0.