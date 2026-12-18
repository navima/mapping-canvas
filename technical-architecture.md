# Technical Architecture and MVP Plan

## Purpose

This document turns [project.md](project.md) into a buildable architecture and delivery sequence. Product requirements and user-confirmed constraints are treated as fixed; implementation details are recommendations that can be adjusted as the MVP is built.

## Confirmed Constraints

- React, TypeScript, Vite, and react-konva; deploy as a static site.
- Support the latest stable Firefox and Chromium-based desktop browsers, including touch laptops and tablets; phone-sized layouts are out of scope.
- Use standard file selection and download behavior across supported browsers. Chromium may enhance this with direct file-handle open/save.
- On touchscreens, one finger operates the active tool; two fingers pan or pinch-zoom the canvas.
- A `.maproj` is a ZIP archive containing JSON project data and WebP image assets.
- Imported PNG, JPEG, and WebP images are encoded as lossless WebP for project storage.
- A completed canvas gesture is one undo step. Undo history is session-only and is not saved in the project.
- Opening a project fits the canvas view to its contents; camera position is not saved.
- Project files are shared by users as independent local copies. Real-time collaboration is not planned.
- Plan for keyboard shortcuts, but do not implement them in the MVP.

## System Shape

```mermaid
flowchart LR
  UI[React workspace UI] --> Commands[Editor commands]
  Canvas[react-konva canvas] --> Commands
  Commands --> Model[Project document state]
  Model --> Canvas
  Model --> History[Undo and redo history]
  Model --> IO[Project import and export]
  Assets[Local image assets] --> Canvas
  Assets --> IO
  IO --> Files[.maproj ZIP files]
```

Keep the project document independent of React components and Konva nodes. The document is the source of truth; the canvas renders it, and both canvas gestures and property controls dispatch the same editor commands.

## Application Modules

- **Workspace UI:** toolbar, canvas, layer list, property window, scale controls, and status messages.
- **Editor core:** document types, validation, coordinate math, selectors, and commands for object, layer, style, and scale changes.
- **History:** records completed document commands and applies their inverses for undo/redo.
- **Canvas renderer:** maps document layers and objects to Konva nodes; translates pointer gestures to editor commands.
- **Asset manager:** imports image files, encodes WebP, holds asset bytes during the editing session, and resolves object asset IDs for rendering.
- **Project file service:** validates, reads, and writes the `.maproj` ZIP and coordinates browser file handles.

Suggested source boundaries:

```text
src/
  app/                 workspace shell and panels
  editor/              document model, commands, history, selectors
  canvas/              Konva stage, object renderers, interactions
  assets/              import, WebP encoding, in-memory asset store
  project-file/        schema validation, ZIP read/write, file handles
```

## Project Document Model

Use a versioned JSON document with discriminated object types. A representative shape is:

```ts
type ProjectDocument = {
  schemaVersion: number;
  id: string;
  layers: Layer[]; // Ordered bottom-to-top
  objects: CanvasObject[];
  styles: ProjectStyleDefaults;
  scale: ScaleCalibration | null;
};

type CanvasObject = {
  id: string;
  layerId: string;
  position: { x: number; y: number };
  rotation: number; // Degrees
  zOrder: number; // Order within its layer
  styleOverrides: Partial<ObjectStyle>;
  // Type-specific image, label, area, or path data
};
```

Use finite floating-point project coordinates, with geometry stored in object-local coordinates. Position and rotation transform each object's local geometry into project coordinates. Project coordinates are independent of screen pixels; pan and zoom belong to transient view state. Scale calibration maps a measured project-coordinate distance to a real-world distance in meters and affects measurement display, not stored geometry.

Store image bytes outside the JSON document. Image objects refer to an asset ID; an asset record contains its ID, WebP media type, and bytes. Project defaults and optional object overrides remain separate; resolve their effective style when rendering or displaying properties.

Validate at the editor boundary: unique IDs, valid layer references, finite transforms and geometry, valid z-order, valid scale values, supported object types, and valid asset references. Use a runtime schema validator and version the document from its first release.

## Canvas and Interaction

- Use one Konva layer per document layer, ordered to match the document. Within each, render objects in ascending z-order so higher values appear above lower values.
- Keep camera pan and zoom outside the saved project document. Convert pointer coordinates through the inverse camera transform before editing document geometry.
- The select tool supports hit testing, selection, movement, and rotation handles. Image dimensions, label properties, area vertices, and path points are editable through object-specific controls.
- Use Pointer Events for mouse, pen, and touch input. On touchscreens, route one-finger input to the active tool and reserve two-finger gestures for canvas pan and pinch-zoom.
- Drawing tools build temporary geometry during pointer movement and commit one create command on completion. Cancelled gestures do not modify the document.
- Property-window edits and canvas edits use the same commands, keeping the inspector and renderer consistent.
- Use viewport intersection to avoid rendering objects that cannot appear on screen. Start with simple object bounds; benchmark dense projects before adding caching or more complex spatial indexing.
- Render measurement and calibration guides as transient overlays, not persistent canvas objects. A calibration interaction records two project points and the entered real-world distance.

## Commands and Undo/Redo

Represent each completed document edit as a command with enough before/after data to apply and reverse it. Keep history metadata-only: image bytes live in the asset manager and are not copied into history entries.

- A move, rotation, resize, draw, or multi-object transform commits once when its gesture ends.
- A property edit commits as one command when the user confirms or leaves the field.
- Create/delete, style edits, layer changes, z-order changes, and scale calibration are undoable.
- New edits clear the redo stack. Loading or creating a project starts a fresh history.
- Keep selection, active tool, open panels, and camera state out of document history unless a later requirement makes them project content.

## `.maproj` File Format and Local I/O

Recommended archive layout:

```text
project.maproj
  project.json
  assets/<asset-id>.webp
```

`project.json` contains the versioned document and an asset manifest. Image objects reference asset IDs; the manifest maps each ID to an archive path and dimensions. Never put image bytes in base64 inside the JSON.

On import, decode PNG/JPEG/WebP files and use a WebP encoder with an explicit lossless mode. Do not assume `canvas.toBlob("image/webp", 1)` guarantees lossless encoding. Run decoding, encoding, and ZIP work in a Web Worker where practical so large images do not block editing. Store only the encoded WebP in the project unless preserving original sources is separately required.

Use a standard file input for opening and a browser download for saving in all supported browsers. In Chromium, feature-detect `showOpenFilePicker` and `showSaveFilePicker` and offer direct open/save when available; retain the file handle for subsequent saves after permission is granted. Firefox must remain fully usable without these APIs. Validate archive entries and the JSON schema before replacing the current project. Treat loaded files as untrusted: reject unexpected paths and malformed records, and show a useful error without partially loading a project. ZIP compression can be disabled for WebP entries because they are already compressed.

The static site has no server-side project storage. Test against the latest stable Firefox and Chromium-based desktop browsers, including touch laptops and tablets. Verify Chromium file-handle behavior in secure contexts and the standard file-input/download fallback in Firefox; unsupported optional file-handle APIs must not block project workflows.

## Test and Quality Strategy

- **Editor-core unit tests:** coordinate conversion, scale math, z-order, style resolution, validation, commands, and undo/redo inverses.
- **Project-file tests:** round-trip documents and WebP assets; reject malformed JSON, unsupported schema versions, missing assets, and invalid archive paths.
- **Component tests:** inspector edits, layer operations, tool state, and accessible control behavior.
- **Browser tests:** drag/drop image import, selection and transforms, drawing, calibration and measurement, undo/redo, save/reopen in Firefox and Chromium, touch gestures on a tablet-sized viewport, and static-hosted startup.
- **Performance checks:** representative image sizes and object counts; verify pan/zoom and selection remain responsive with offscreen objects present.

Use Vitest for unit/component tests and Playwright for browser workflows. Keep fixtures small and include a project with every object type and multiple layers for round-trip coverage.

## Delivery Plan

### 1. Foundation

Create the Vite React/TypeScript app, test and lint setup, static build, app shell, and feature detection for optional Chromium file handles. Establish Firefox and Chromium as the browser test matrix from the start.

**Exit:** the app builds and serves as a static site; standard project open/save flows are available in Firefox, with direct file handles enabled when available in Chromium.

### 2. Document and File Contract

Define the versioned document schema, object/layer invariants, asset IDs, scale representation, and `.maproj` archive layout. Implement validation and JSON/ZIP round trips with test fixtures.

**Exit:** a fixture with all object types and embedded WebP assets round-trips with equivalent document data; malformed archives fail safely.

### 3. Canvas Navigation and Objects

Implement the Konva stage, pan/zoom camera, layer rendering, image/label/area/path renderers, viewport culling, selection, and basic move/rotate/resize interactions.

**Exit:** each object type renders and can be selected and transformed; saved geometry is independent of camera movement and zoom.

### 4. Editing Workflows

Implement image drag/drop and WebP conversion, label creation, area/path drawing and vertex editing, property-window controls, layer management, project styling, and z-order editing.

**Exit:** edits through canvas and inspector stay synchronized; every object belongs to one layer; style overrides and z-order affect only intended objects.

### 5. Scale, History, and Persistence

Implement scale calibration and measurement, command-based undo/redo, open/save through browser file handles, image embedding, and fit-content view on project load.

**Exit:** the acceptance workflows work end to end; a saved project opens independently without source image paths, and document edits undo/redo at the agreed granularity.

### 6. Hardening and Release

Run browser tests, verify the agreed browser matrix and static host, test archive error handling and large-image behavior, and document `.maproj` versioning.

**Exit:** production static build passes tests, file round trips are reliable, and known browser and project-size limitations are documented.

## Risks and Mitigations

- **Browser WebP encoding may not expose lossless mode:** use a dedicated encoder with an explicit lossless option and test pixel equivalence.
- **Large image processing can exhaust memory or freeze the UI:** process in a worker, release temporary bitmaps and object URLs, and show progress/errors for long operations.
- **Konva performance may degrade with dense geometry:** measure with representative fixtures, cull offscreen objects, and add spatial indexing only when evidence warrants it.
- **File-handle APIs vary by browser and hosting context:** keep them as a Chromium enhancement, retain the standard Firefox fallback, and verify secure-context behavior on the static host.
- **Future schema changes can break shared files:** include `schemaVersion`, reject unsupported versions clearly, and add explicit migrations when formats evolve.