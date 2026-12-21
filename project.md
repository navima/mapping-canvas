# Mapping Canvas

## Project Overview

Build a web app for creating and editing maps on an infinite 2D canvas. Users assemble a map from image references, town and place labels, vector areas and paths, then calibrate the project to real-world scale and measure distances.

The interface is an editing workspace: a canvas with selectable tools, a layer panel, and a property window that shows editable properties for the current selection.

## MVP Goals

- Provide an effectively infinite, pannable and zoomable canvas.
- Let users place and edit map objects, with position and rotation available on every object.
- Support one real-world scale calibration per project and show measured distances in metric units.
- Support multiple image objects on the same canvas.
- Organize every object in exactly one layer.
- Make visual styles configurable as project defaults, with per-object overrides.
- Support undo and redo, and self-contained project files for saving and loading.

## Canvas Objects

The MVP has five object types:

| Type | Purpose | Core properties |
| --- | --- | --- |
| Image | Place a map, scan, or other visual reference | Image source, position, rotation, size, opacity |
| Label | Name a town, landmark, or other place | Text, position, rotation, typography, color, alignment |
| Area | Draw a filled region or border | Closed vector geometry, position, rotation, fill, outline |
| Path | Draw a road, route, or other line | Vector geometry, position, rotation, stroke, width, opacity, dash style, optional path-aligned label |
| Empty | Keep a non-rendering reference point for notes and links | Position, description |

Every object has a stable identity, a type, a position, a rotation, an editable z-order within its layer, and membership in exactly one layer. Geometry-based objects store their vector geometry in object-local coordinates and use the object's position and rotation as a transform. Image dimensions and vector geometry must have defined editing controls in the property window.

Objects can be created, selected, moved, rotated, edited, and deleted. Selecting an object exposes its applicable properties in the property window. Changes made in the property window update the canvas, and direct canvas edits update the displayed properties.

## Tools and Workspace

Provide selectable tools for:

- Selecting and transforming existing objects.
- Placing labels and adding images by dragging image files onto the canvas.
- Placing non-rendering empty reference points.
- Drawing areas and paths.
- Calibrating project scale.
- Measuring distance.

Dropping a PNG, JPEG, or WebP image file onto the canvas creates an image object at the drop location. The image data is stored locally as part of the project, not as a temporary browser reference or external URL. Image cropping is not required in the MVP.

The workspace provides a visible active-tool state, canvas navigation, layer visibility and ordering controls, and a property window for the current selection. The property window is empty or shows an appropriate neutral state when no object is selected.

## Layers and Overlap

- Each object belongs to one and only one layer at a time.
- Layers have an explicit stack order, which determines rendering order between layers.
- Within a layer, objects render by z-order. New objects default to the top of their layer, and users can edit an object's z-order in the property window.
- Layer controls allow users to create, rename, reorder, show, and hide layers. Hiding a layer hides all of its objects without changing their data.
- Moving an object to another layer changes its single layer membership; it does not duplicate the object.

## Scale and Measurement

Each project has one real-world scale calibration. The user defines it by identifying a canvas distance and entering its corresponding real-world distance in metric units. The app uses that calibration to report distances measured between points on the canvas. Metric units are used throughout the MVP; user-selectable unit systems are not required.

Measurement is an interactive tool and does not need to be one of the four persistent canvas object types in the MVP. Display the measured real-world value and unit while measuring. Changing the project calibration updates subsequent measurements; object positions and geometry remain in canvas coordinates.

## Styling

Each object type has project-level style defaults. New objects inherit the current project defaults for their type. Users can override supported style properties on an individual object without changing other objects. Where an override exists, it takes precedence over the project default; users can reset an overridden property to the project default.

At minimum, expose relevant typography and color settings for labels, fill and outline settings for areas, stroke settings for paths, and opacity for images. Keep geometry and placement properties separate from style properties.

Roads and rivers may have optional labels laid out along their path geometry and centered on the longest visible portion of the path. Path labels use the shared label archetypes and formatting options, including typography, color, glow, background, and justification.

## History and Project Files

- Users can undo and redo changes to project content, including object creation, deletion, transforms, property and style edits, layer changes, and scale calibration.
- Users can save a project to a file and load a project from a file.
- A project is saved as one self-contained `.maproj` file: a ZIP archive containing JSON project data and WebP image assets. Loading it does not depend on original image paths or external URLs.
- Saving and loading preserve object properties, geometry, z-order, layer membership and order, project styles, and scale calibration.
- Projects can be shared as files. Opening a shared project creates an independent local copy; there is no shared live state or real-time multi-user editing.

## Technical Direction

Use React and TypeScript with Vite for the web app, and react-konva for the interactive 2D canvas. The application must be deployable as a static site, with project data opened and saved as local files. Support the latest stable Firefox and Chromium-based desktop browsers, including touch laptops and tablets; phone-sized layouts are out of scope. Use standard file selection and download behavior across browsers, with direct file-handle open/save as a Chromium enhancement. On touchscreens, one finger operates the active tool and two fingers pan or zoom the canvas. Keep project document data and editing operations distinct from canvas rendering. Plan the interface and commands to accommodate keyboard shortcuts later, but do not implement shortcuts initially.

## MVP Acceptance Criteria

1. A user can navigate the canvas and create, select, move, rotate, edit, and delete each supported object type.
2. The property window shows and edits the selected object's relevant properties, including position and rotation.
3. Multiple image objects can coexist and be independently transformed.
4. Areas and paths can be drawn as editable vector geometry and styled independently.
5. Objects can be organized into layers, and each object belongs to exactly one layer.
6. Layer stack order controls overlap between layers; object z-order controls overlap within each layer and is editable in the property window.
7. Project-level style defaults apply to new objects, and per-object overrides affect only the selected object.
8. A user can calibrate project scale once and measure a canvas distance in metric units.
9. Dropping a PNG, JPEG, or WebP file onto the canvas creates an image object and stores its image data locally in the project.
10. Project content edits can be undone and redone.
11. Saving and reopening a `.maproj` ZIP file restores its JSON project data and WebP images without relying on external files or URLs.
12. A shared project file opens as an independent local copy for each user.
13. The app can be deployed as a static site.
14. The app works in the latest stable Firefox and Chromium-based desktop browsers and supports touch interaction on laptops and tablets.

## Future Considerations

- Keyboard shortcuts are planned for a later release, but are not part of the MVP.
- Shared projects are independent local copies; synchronized collaboration is not planned.