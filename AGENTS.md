# AGENTS.md

## Project

Mapping Canvas is a static React/TypeScript web app for editing maps on an infinite 2D canvas. Use the requirements in `project.md` and implementation direction in `technical-architecture.md`; product requirements are fixed unless the user updates them.

## Stack

- React, TypeScript, and Vite
- react-konva for canvas rendering and interactions
- Vitest for unit/component tests
- Playwright for browser tests
- ZIP-based `.maproj` project files

## Architecture Rules

- Keep the project document independent of React and Konva; the document is the source of truth.
- Route property and canvas edits through editor commands. Keep selection, active tools, camera state, and undo history metadata out of the saved document.
- Keep model, history, canvas, assets, and project-file behavior in separate modules under `src/app`, `src/editor`, `src/canvas`, `src/assets`, and `src/project-file` as the app is created.
- Represent project coordinates separately from screen/camera coordinates. Geometry is object-local; position and rotation transform it.
- Store image assets outside project JSON and encode imports as lossless WebP.
- Commit completed gestures as one undo step. Save and loading reset history.

## Implementation Priorities

1. Preserve document invariants: unique IDs, exactly one valid layer per object, finite transforms, valid geometry, valid z-order, valid scale, and valid asset references.
2. Render document layers bottom-to-top and objects in ascending z-order within each layer.
3. Use Pointer Events and inverse camera transforms for mouse, pen, and touch input.
4. Reserve one-finger active-tool interaction and two-finger pan/pinch zoom for touch devices.
5. Keep standard file input/download flows in all browsers. Use Chromium file-handle APIs only as enhancements.
6. Validate `.maproj` archives and JSON before loading; never rely on original image paths or external URLs.

## Working Changes

- Make minimal, idiomatic TypeScript changes consistent with the existing codebase.
- Prefer focused unit/component tests and browser workflows for behavior changes.
- Add or update tests for document validation, commands, undo/redo, file round trips, rendering interactions, and cross-browser workflows.
- Do not add keyboard shortcuts, live collaboration, phone layouts, or unit systems beyond the MVP without a request.
- Verify static production builds and Firefox/Chromium behavior whenever the implementation reaches browser-facing or file-I/O work.
