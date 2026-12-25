import { describe, expect, it } from "vitest";
import { createProject } from "../model/createProject";
import { createEditorState, editorReducer } from "./history";

describe("editor history", () => {
  it("renames resolved description links in the same undo step", () => {
    const project = createProject();
    const base = { type: "empty" as const, layerId: project.layers[1].id, position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {} };
    const target = { ...base, id: "target", name: "Harbor", zOrder: 2, description: "Self: [[Harbor]]" };
    const notes = { ...base, id: "notes", name: "Notes", description: "Visit **[[ harbor ]]** and [[HARBOR]]. `[[Harbor]]` [link [[Harbor]]](https://example.com) [[Harbor town]]" };
    const initial = createEditorState({ ...project, objects: [target, notes] });
    const renamed = editorReducer(initial, { type: "execute", command: { type: "object.update", objectId: target.id, updates: { name: "Port" } } });
    expect(renamed.document.objects[0].description).toBe("Self: [[Port]]");
    expect(renamed.document.objects[1].description).toBe("Visit **[[Port]]** and [[Port]]. `[[Harbor]]` [link [[Harbor]]](https://example.com) [[Harbor town]]");
    const undone = editorReducer(renamed, { type: "undo" });
    expect(undone.document).toEqual(initial.document);
    expect(editorReducer(undone, { type: "redo" }).document).toEqual(renamed.document);
  });

  it("uses displayed names and only updates links resolving to the renamed object", () => {
    const project = createProject();
    const base = { type: "empty" as const, layerId: project.layers[1].id, position: { x: 0, y: 0 }, rotation: 0, styleOverrides: {} };
    const first = { ...base, id: "first", name: "Harbor", zOrder: 3 };
    const duplicate = { ...base, id: "duplicate", name: "harbor", zOrder: 2 };
    const fallback = { ...base, id: "fallback", zOrder: 1, description: "[[Harbor]] [[Empty 3]]" };
    const initial = createEditorState({ ...project, objects: [first, duplicate, fallback] });
    const renamedDuplicate = editorReducer(initial, { type: "execute", command: { type: "object.update", objectId: duplicate.id, updates: { name: "Bay" } } });
    expect(renamedDuplicate.document.objects[2].description).toBe("[[Harbor]] [[Empty 3]]");
    const renamedFallback = editorReducer(renamedDuplicate, { type: "execute", command: { type: "object.update", objectId: fallback.id, updates: { name: "Outpost" } } });
    expect(renamedFallback.document.objects[2].description).toBe("[[Harbor]] [[Outpost]]");
  });

  it("preserves Markdown text when link names contain entities or formatting characters", () => {
    const project = createProject();
    const base = { type: "empty" as const, layerId: project.layers[1].id, position: { x: 0, y: 0 }, rotation: 0, styleOverrides: {}, zOrder: 0 };
    const initial = createEditorState({ ...project, objects: [
      { ...base, id: "target", name: "Fish & Chips" },
      { ...base, id: "notes", description: "[[Fish &amp; Chips]]" },
    ] });
    const renamed = editorReducer(initial, { type: "execute", command: { type: "object.update", objectId: "target", updates: { name: "A * B & C" } } });
    expect(renamed.document.objects[1].description).toBe("[[A \\* B &amp; C]]");
    const renamedAgain = editorReducer(renamed, { type: "execute", command: { type: "object.update", objectId: "target", updates: { name: "Cafe" } } });
    expect(renamedAgain.document.objects[1].description).toBe("[[Cafe]]");
  });

  it("updates links only when the effective display name changes", () => {
    const project = createProject();
    const area = { id: "area", type: "area" as const, kind: "region" as const, smoothness: 0, layerId: project.layers[1].id, position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {}, name: "Region", label: "Old label", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], ...project.styles.area, description: "[[Region]] [[Old label]]" };
    const initial = createEditorState({ ...project, objects: [area] });
    const changedLabel = editorReducer(initial, { type: "execute", command: { type: "object.update", objectId: area.id, updates: { label: "New label" } } });
    expect(changedLabel.document.objects[0].description).toBe("[[Region]] [[Old label]]");
    const removedName = editorReducer(changedLabel, { type: "execute", command: { type: "object.update", objectId: area.id, updates: { name: "" } } });
    expect(removedName.document.objects[0].description).toBe("[[New label]] [[Old label]]");
  });

  it("converts object types with valid defaults and supports undo and redo", () => {
    const project = createProject();
    project.labelArchetypes = [{ id: "default", name: "Default", parentId: null, style: { fontSize: 24, color: "#123456" } }];
    const label = {
      id: "convert-me", type: "label" as const, layerId: project.layers[1].id,
      position: { x: 12, y: 24 }, rotation: 30, zOrder: 4, locked: true, visible: false,
      description: "A reference", styleOverrides: {}, text: "Town", fontSize: 18,
      color: "#26332d", alignment: "left" as const,
    };
    const asset = { id: "image-asset", name: "Map detail", mediaType: "image/webp" as const, width: 120, height: 80 };
    const initial = createEditorState({ ...project, assets: [asset], objects: [label] });
    const pathState = editorReducer(initial, { type: "execute", command: { type: "object.convert", objectId: label.id, targetType: "path" } });
    const path = pathState.document.objects[0];
    expect(path).toMatchObject({
      id: label.id, type: "path", layerId: label.layerId, position: label.position,
      rotation: label.rotation, zOrder: label.zOrder, locked: true, visible: false,
      description: label.description, label: label.text, points: [{ x: 0, y: 0 }, { x: 80, y: 0 }],
    });

    const labelState = editorReducer(pathState, { type: "execute", command: { type: "object.convert", objectId: label.id, targetType: "label" } });
    expect(labelState.document.objects[0]).toMatchObject({ type: "label", fontSize: 24, color: "#123456", cullingSize: 24 });

    const areaState = editorReducer(pathState, { type: "execute", command: { type: "object.convert", objectId: label.id, targetType: "area" } });
    expect(areaState.document.objects[0]).toMatchObject({ type: "area", label: label.text });
    expect((areaState.document.objects[0] as { points: unknown[] }).points).toEqual([{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 40, y: 40 }]);

    const imageState = editorReducer(areaState, { type: "execute", command: { type: "object.convert", objectId: label.id, targetType: "image" } });
    expect(imageState.document.objects[0]).toMatchObject({ type: "image", assetId: asset.id, width: asset.width, height: asset.height, name: label.text });
    expect(editorReducer(imageState, { type: "undo" }).document).toEqual(areaState.document);
    expect(editorReducer(editorReducer(imageState, { type: "undo" }), { type: "redo" }).document).toEqual(imageState.document);
  });

  it("reorders objects within a layer as one undoable command", () => {
    const project = createProject();
    const base = { type: "label" as const, layerId: project.layers[1].id, position: { x: 0, y: 0 }, rotation: 0, zOrder: 3, styleOverrides: {}, text: "Town", fontSize: 18, color: "#26332d", alignment: "left" as const };
    const objects = [{ ...base, id: "first" }, { ...base, id: "second" }, { ...base, id: "third", zOrder: -1 }, { ...base, id: "other", layerId: project.layers[0].id }];
    const initial = createEditorState({ ...project, objects });
    const reordered = editorReducer(initial, { type: "execute", command: { type: "object.reorder", objectId: "third", targetId: "first", position: "before" } });
    expect(reordered.document.objects.filter((object) => object.layerId === base.layerId).sort((left, right) => right.zOrder - left.zOrder).map((object) => object.id)).toEqual(["third", "first", "second"]);
    expect(reordered.document.objects.find((object) => object.id === "other")).toEqual(objects[3]);
    expect(editorReducer(reordered, { type: "undo" }).document).toEqual(initial.document);
    expect(editorReducer(editorReducer(reordered, { type: "undo" }), { type: "redo" }).document).toEqual(reordered.document);
    expect(editorReducer(reordered, { type: "execute", command: { type: "object.reorder", objectId: "third", targetId: "other", position: "before" } })).toBe(reordered);
    expect(editorReducer(reordered, { type: "execute", command: { type: "object.reorder", objectId: "third", targetId: "first", position: "before" } })).toBe(reordered);
    const sparse = createEditorState({ ...project, objects: [{ ...objects[0], zOrder: 20 }, { ...objects[1], zOrder: 5 }, objects[2], objects[3]] });
    const sparseReordered = editorReducer(sparse, { type: "execute", command: { type: "object.reorder", objectId: "third", targetId: "first", position: "before" } });
    expect(sparseReordered.document.objects.slice(0, 3).map((object) => object.zOrder)).toEqual([5, -1, 20]);
  });

  it("undoes and redoes mask strokes without retaining superseded mask assets", () => {
    const project = createProject();
    const imageAsset = { id: "image", mediaType: "image/webp" as const, width: 10, height: 10 };
    const image = { id: "object", type: "image" as const, layerId: project.layers[0].id, position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {}, assetId: imageAsset.id, width: 10, height: 10, opacity: 1 };
    const initial = createEditorState({ ...project, assets: [imageAsset], objects: [image] });
    const first = { id: "mask-1", mediaType: "image/webp" as const, width: 10, height: 10 };
    const second = { ...first, id: "mask-2" };
    const painted = editorReducer(initial, { type: "execute", command: { type: "image.mask", objectId: image.id, asset: first } });
    const repainted = editorReducer(painted, { type: "execute", command: { type: "image.mask", objectId: image.id, asset: second } });
    expect(repainted.document.assets).toEqual([imageAsset, second]);
    const undone = editorReducer(repainted, { type: "undo" });
    expect(undone.document).toEqual(painted.document);
    expect(editorReducer(undone, { type: "redo" }).document).toEqual(repainted.document);
  });
  it("undoes layer creation, edits, ordering, and object membership", () => {
    const project = createProject();
    const label = {
      id: "label-1", type: "label" as const, layerId: project.layers[1].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 3, styleOverrides: {},
      text: "Town", fontSize: 18, color: "#26332d", alignment: "left" as const,
    };
    const initial = createEditorState({ ...project, objects: [label] });
    const added = editorReducer(initial, { type: "execute", command: { type: "layer.add", layer: { id: "new-layer", name: "Notes", visible: true } } });
    const renamed = editorReducer(added, { type: "execute", command: { type: "layer.update", layerId: "new-layer", updates: { name: "Details", visible: false } } });
    const reordered = editorReducer(renamed, { type: "execute", command: { type: "layer.move", layerId: "new-layer", direction: "down" } });
    const moved = editorReducer(reordered, { type: "execute", command: { type: "object.update", objectId: label.id, updates: { layerId: "new-layer" } } });

    expect(moved.document.layers.map((layer) => layer.name)).toEqual(["Images", "Details", "Labels"]);
    expect(moved.document.objects).toEqual([{ ...label, layerId: "new-layer" }]);
    const undone = editorReducer(moved, { type: "undo" });
    expect(undone.document).toEqual(reordered.document);
    expect(editorReducer(undone, { type: "redo" }).document).toEqual(moved.document);
    expect(editorReducer(editorReducer(editorReducer(undone, { type: "undo" }), { type: "undo" }), { type: "undo" }).document).toEqual(initial.document);
    expect(() => editorReducer(moved, { type: "execute", command: { type: "object.update", objectId: label.id, updates: { layerId: "missing" } } })).toThrow("Unknown layer");
  });

  it("undoes and redoes scale calibration", () => {
    const initial = createEditorState(createProject());
    const calibrated = editorReducer(initial, {
      type: "execute",
      command: { type: "scale.set", scale: { canvasDistance: 200, meters: 500 } },
    });

    expect(calibrated.document.scale).toEqual({ canvasDistance: 200, meters: 500 });
    const undone = editorReducer(calibrated, { type: "undo" });
    expect(undone.document.scale).toBeNull();
    expect(editorReducer(undone, { type: "redo" }).document.scale).toEqual({ canvasDistance: 200, meters: 500 });
  });

  it("undoes and redoes a completed object update", () => {
    const initial = createProject();
    const label = {
      id: "label-1",
      type: "label" as const,
      layerId: initial.layers[0].id,
      position: { x: 12, y: 24 },
      rotation: 0,
      zOrder: 0,
      styleOverrides: {},
      text: "Town",
      fontSize: initial.styles.label.fontSize,
      color: initial.styles.label.color,
      alignment: initial.styles.label.alignment,
    };
    const withLabel = editorReducer(createEditorState(initial), { type: "execute", command: { type: "object.add", object: label } });
    const moved = editorReducer(withLabel, {
      type: "execute",
      command: { type: "object.update", objectId: label.id, updates: { position: { x: 40, y: 50 } } },
    });

    const undone = editorReducer(moved, { type: "undo" });
    expect(undone.document.objects[0].position).toEqual({ x: 12, y: 24 });
    expect(editorReducer(undone, { type: "redo" }).document.objects[0].position).toEqual({ x: 40, y: 50 });
  });

  it("clears redo history after a new command", () => {
    const initial = createProject();
    const state = createEditorState(initial);
    const undone = editorReducer(state, { type: "undo" });

    expect(editorReducer(undone, { type: "redo" })).toBe(undone);
  });

  it("replaces only the image asset and restores it through undo and redo", () => {
    const project = createProject();
    const asset = { id: "original", mediaType: "image/webp" as const, width: 40, height: 30 };
    const image = {
      id: "image-1", type: "image" as const, layerId: project.layers[0].id,
      position: { x: 12, y: 24 }, rotation: 30, zOrder: 2, styleOverrides: {},
      assetId: asset.id, width: 80, height: 60, opacity: 0.5,
    };
    const withImage = editorReducer(createEditorState(project), { type: "execute", command: { type: "image.add", object: image, asset } });
    const replacement = { id: "replacement", mediaType: "image/webp" as const, width: 10, height: 20 };
    const replaced = editorReducer(withImage, { type: "execute", command: { type: "image.replace", objectId: image.id, asset: replacement } });

    expect(replaced.document.objects[0]).toEqual({ ...image, assetId: replacement.id });
    const undone = editorReducer(replaced, { type: "undo" });
    expect(undone.document.objects[0]).toEqual(image);
    expect(editorReducer(undone, { type: "redo" }).document).toEqual(replaced.document);
  });

  it("only removes unreferenced images and restores them through undo and redo", () => {
    const project = createProject();
    const asset = { id: "asset-1", mediaType: "image/webp" as const, width: 40, height: 30, labelBackgroundName: "Tile" };
    const background = { type: "asset" as const, assetId: asset.id };
    const label = { id: "label", type: "label" as const, layerId: project.layers[1].id, position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {}, text: "Label", fontSize: 18, color: "#000000", alignment: "left" as const };
    const image = { id: "image", type: "image" as const, layerId: project.layers[0].id, position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {}, assetId: asset.id, width: 40, height: 30, opacity: 1 };
    const base = { ...project, assets: [asset] };
    const command = { type: "asset.remove" as const, assetId: asset.id };
    for (const referenced of [
      { ...base, objects: [image] },
      { ...base, objects: [{ ...label, background }] },
      { ...base, objects: [{ ...label, styleOverrides: { background } }] },
      { ...base, styles: { ...base.styles, label: { ...base.styles.label, background } } },
      { ...base, labelArchetypes: [{ id: "default", name: "Default", style: { background } }] },
    ]) {
      expect(() => editorReducer(createEditorState(referenced), { type: "execute", command })).toThrow("Asset is referenced");
    }
    const initial = createEditorState(base);
    const removed = editorReducer(initial, { type: "execute", command });
    expect(removed.document.assets).toEqual([]);
    const undone = editorReducer(removed, { type: "undo" });
    expect(undone.document.assets).toEqual([asset]);
    expect(editorReducer(undone, { type: "redo" }).document.assets).toEqual([]);
  });

  it("only removes unreferenced fonts and restores them through undo and redo", () => {
    const project = createProject();
    const font = { id: "project-font-1", name: "Map", format: "woff2" as const };
    const label = { id: "label", type: "label" as const, layerId: project.layers[1].id, position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {}, text: "Label", fontSize: 18, color: "#000000", alignment: "left" as const };
    const base = { ...project, fonts: [font] };
    const command = { type: "font.remove" as const, fontId: font.id };
    for (const referenced of [
      { ...base, objects: [{ ...label, fontFamily: font.id }] },
      { ...base, objects: [{ ...label, styleOverrides: { fontFamily: font.id } }] },
      { ...base, styles: { ...base.styles, label: { ...base.styles.label, fontFamily: font.id } } },
      { ...base, labelArchetypes: [{ id: "default", name: "Default", style: { fontFamily: font.id } }] },
    ]) {
      expect(() => editorReducer(createEditorState(referenced), { type: "execute", command })).toThrow("Font is referenced");
    }
    const removed = editorReducer(createEditorState(base), { type: "execute", command });
    expect(removed.document.fonts).toEqual([]);
    const undone = editorReducer(removed, { type: "undo" });
    expect(undone.document.fonts).toEqual([font]);
    expect(editorReducer(undone, { type: "redo" }).document.fonts).toEqual([]);
  });
});