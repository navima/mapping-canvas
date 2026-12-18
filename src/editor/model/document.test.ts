import { describe, expect, it } from "vitest";
import { applyCommand } from "../commands/applyCommand";
import { createProject } from "./createProject";
import { parseProjectDocument } from "./document";

describe("project document foundation", () => {
  it("validates and adds reusable label backgrounds", () => {
    const project = createProject();
    const label = {
      id: "label-1", type: "label" as const, layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {},
      text: "Town", fontSize: 18, color: "#26332d", alignment: "left" as const,
    };
    const withLabel = applyCommand(project, { type: "object.add", object: label });
    expect(() => applyCommand(withLabel, { type: "object.update", objectId: label.id, updates: { background: { type: "asset", assetId: "missing" } } })).toThrow("Unknown label background asset");
    const asset = { id: "tile-1", mediaType: "image/webp" as const, width: 16, height: 16, labelBackgroundName: "Tile" };
    const result = applyCommand(withLabel, { type: "label-background.add", objectId: label.id, asset });
    expect(result.assets).toEqual([asset]);
    expect(result.objects[0]).toMatchObject({ background: { type: "asset", assetId: asset.id } });
  });
  it("rejects labels referencing unavailable fonts and duplicate font ids", () => {
    const project = createProject();
    const label = {
      id: "label-1", type: "label", layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {},
      text: "Town", fontSize: 18, fontFamily: "project-font-1", color: "#26332d", alignment: "left",
    };
    const font = { id: "project-font-1", name: "Map Font", format: "woff2" };
    expect(() => parseProjectDocument({ ...project, objects: [label] })).toThrow("Unknown font");
    expect(() => parseProjectDocument({ ...project, fonts: [font, font] })).toThrow("Duplicate font id");
  });

  it("accepts negative integer z-order values", () => {
    const project = createProject();
    const label = {
      id: "label-negative-z", type: "label" as const, layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: -3, styleOverrides: {},
      text: "Below baseline", fontSize: 18, color: "#26332d", alignment: "left" as const,
    };

    expect(parseProjectDocument({ ...project, objects: [label] }).objects[0].zOrder).toBe(-3);
    expect(applyCommand(project, { type: "object.add", object: label }).objects[0].zOrder).toBe(-3);
  });

  it("creates a valid empty project with labels above images", () => {
    const project = createProject("Field notes");

    expect(parseProjectDocument(project)).toEqual(project);
    expect(project.layers.map(({ name, visible }) => ({ name, visible }))).toEqual([
      { name: "Images", visible: true },
      { name: "Labels", visible: true },
    ]);
    expect(project.objects).toEqual([]);
  });

  it("rejects objects without a valid layer", () => {
    const project = createProject();
    const object = {
      id: "label-1",
      type: "label" as const,
      layerId: "missing-layer",
      position: { x: 0, y: 0 },
      rotation: 0,
      zOrder: 0,
      styleOverrides: {},
      text: "Harbor",
      fontSize: 18,
      color: "#26332d",
      alignment: "left" as const,
    };

    expect(() => applyCommand(project, { type: "object.add", object })).toThrow();
    expect(() => parseProjectDocument({ ...project, layers: [project.layers[0], project.layers[0]] })).toThrow("Duplicate layer id");
  });

  it("defaults missing label alignment in older project data", () => {
    const project = createProject();
    const legacyProject = {
      ...project,
      styles: { ...project.styles, label: { fontSize: 18, color: "#26332d" } },
      objects: [{
        id: "legacy-label",
        type: "label",
        layerId: project.layers[0].id,
        position: { x: 0, y: 0 },
        rotation: 0,
        zOrder: 0,
        styleOverrides: {},
        text: "Old map",
        fontSize: 18,
        color: "#26332d",
      }],
    };

    expect(parseProjectDocument(legacyProject).objects[0]).toMatchObject({ alignment: "left" });
    expect(parseProjectDocument(legacyProject).objects[0].locked).toBeUndefined();
    expect(parseProjectDocument(legacyProject).objects[0]).not.toHaveProperty("fontFamily");
    expect(parseProjectDocument(legacyProject).styles.label.alignment).toBe("left");
  });

  it("adds image metadata and its object atomically", () => {
    const project = createProject();
    const asset = { id: "asset-1", mediaType: "image/webp" as const, width: 640, height: 480 };
    const image = {
      id: "image-1",
      type: "image" as const,
      layerId: project.layers[0].id,
      position: { x: 25, y: 40 },
      rotation: 0,
      zOrder: 0,
      styleOverrides: {},
      assetId: asset.id,
      width: asset.width,
      height: asset.height,
      opacity: 1,
    };

    const result = applyCommand(project, { type: "image.add", object: image, asset });

    expect(result.assets).toEqual([asset]);
    expect(result.objects).toEqual([image]);
  });
});