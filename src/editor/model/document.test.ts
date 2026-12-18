import { describe, expect, it } from "vitest";
import { applyCommand } from "../commands/applyCommand";
import { createProject } from "./createProject";
import { parseProjectDocument } from "./document";

describe("project document foundation", () => {
  it("creates a valid empty project with one visible layer", () => {
    const project = createProject("Field notes");

    expect(parseProjectDocument(project)).toEqual(project);
    expect(project.layers).toHaveLength(1);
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