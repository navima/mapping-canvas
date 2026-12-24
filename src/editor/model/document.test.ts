import { describe, expect, it } from "vitest";
import { applyCommand } from "../commands/applyCommand";
import { createProject } from "./createProject";
import { isAssetReferenced, isFontReferenced, parseProjectDocument, resolveAreaLabelStyle, resolveLabelStyle, resolvePathLabelStyle } from "./document";

describe("project document foundation", () => {
  it("validates reusable label icon references and prevents deleting icons in use", () => {
    const project = createProject();
    const label = { id: "label", type: "label" as const, layerId: project.layers[0].id, position: { x: 1, y: 2 }, rotation: 0, zOrder: 0, styleOverrides: {}, text: "Town", fontSize: 18, color: "#000000", alignment: "left" as const };
    const asset = { id: "icon", mediaType: "image/webp" as const, width: 10, height: 20, labelIconName: "Marker" };
    const icon = { type: "asset" as const, assetId: asset.id };
    expect(() => parseProjectDocument({ ...project, objects: [{ ...label, icon }] })).toThrow("Unknown label icon asset");
    expect(() => parseProjectDocument({ ...project, assets: [{ ...asset, labelIconName: undefined }], objects: [{ ...label, icon }] })).toThrow("Unknown label icon asset");
    const withAsset = applyCommand(parseProjectDocument({ ...project, objects: [label] }), { type: "asset.add", asset });
    const withIcon = applyCommand(withAsset, { type: "object.update", objectId: label.id, updates: { icon } });
    expect(isAssetReferenced(withIcon, asset.id)).toBe(true);
    expect(() => applyCommand(withIcon, { type: "asset.remove", assetId: asset.id })).toThrow("Asset is referenced");
    expect(applyCommand(withIcon, { type: "object.update", objectId: label.id, updates: { icon: { type: "builtin", name: "poi" } } }).objects[0]).toMatchObject({ icon: { type: "builtin", name: "poi" } });
    expect(isAssetReferenced(applyCommand(withIcon, { type: "object.update", objectId: label.id, updates: { icon: null } }), asset.id)).toBe(false);
  });
  it("preserves empty objects, positions, and descriptions", () => {
    const project = createProject();
    const empty = {
      id: "empty-object",
      type: "empty" as const,
      layerId: project.layers[0].id,
      position: { x: 24, y: -16 },
      rotation: 0,
      zOrder: 0,
      styleOverrides: {},
      description: "Linked reference",
      name: "Reference point",
    };
    const parsed = parseProjectDocument({ ...project, objects: [empty] });
    expect(parseProjectDocument(JSON.parse(JSON.stringify(parsed))).objects[0]).toMatchObject(empty);

    const moved = applyCommand(parsed, { type: "object.update", objectId: empty.id, updates: { position: { x: 32, y: -8 } } });
    expect(moved.objects[0]).toMatchObject({ type: "empty", position: { x: 32, y: -8 }, description: "Linked reference", name: "Reference point" });

    const renamed = applyCommand(moved, { type: "object.update", objectId: empty.id, updates: { name: "Waypoint" } });
    expect(renamed.objects[0]).toMatchObject({ type: "empty", name: "Waypoint" });
  });

  it("preserves and validates optional object descriptions", () => {
    const project = createProject();
    const label = { id: "description-label", type: "label" as const, layerId: project.layers[0].id, position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {}, text: "Town", fontSize: 16, color: "#000000", alignment: "left" as const };
    const legacy = parseProjectDocument({ ...project, objects: [label] });
    expect(legacy.objects[0].description).toBeUndefined();
    const updated = applyCommand(legacy, { type: "object.update", objectId: label.id, updates: { description: "# Town\nDetails" } });
    expect(parseProjectDocument(JSON.parse(JSON.stringify(updated))).objects[0].description).toBe("# Town\nDetails");
    expect(() => parseProjectDocument({ ...project, objects: [{ ...label, description: 123 }] })).toThrow();
  });

  it("validates image mask references and protects referenced masks", () => {
    const project = createProject();
    const asset = { id: "image", mediaType: "image/webp" as const, width: 10, height: 10 };
    const mask = { id: "mask", mediaType: "image/webp" as const, width: 10, height: 10 };
    const image = { id: "image-object", type: "image" as const, layerId: project.layers[0].id, position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {}, assetId: asset.id, width: 10, height: 10, opacity: 1 };
    expect(() => parseProjectDocument({ ...project, assets: [asset], objects: [{ ...image, maskAssetId: mask.id }] })).toThrow("Unknown mask asset");
    const withMask = applyCommand(parseProjectDocument({ ...project, assets: [asset], objects: [image] }), { type: "image.mask", objectId: image.id, asset: mask });
    expect(isAssetReferenced(withMask, mask.id)).toBe(true);
    expect(() => applyCommand(withMask, { type: "asset.remove", assetId: mask.id })).toThrow("Asset is referenced");
    expect(applyCommand(withMask, { type: "image.mask", objectId: image.id, asset: null }).assets).toEqual([asset]);
    expect(applyCommand(withMask, { type: "object.remove", objectId: image.id }).assets).toEqual([asset]);
  });
  it("validates, resolves, and preserves area label styles and references", () => {
    const project = createProject();
    const area = { id: "area-style", type: "area", layerId: project.layers[0].id, position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {}, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }], fill: "#ffffff", outline: "#000000", label: "Meadow", labelStyle: { fontFamily: "project-font-one", color: "#ff0000", background: { type: "asset", assetId: "tile" } } };
    const font = { id: "project-font-one", name: "Custom", format: "woff2" };
    const asset = { id: "tile", mediaType: "image/webp", width: 10, height: 10, labelBackgroundName: "Tile" };
    expect(() => parseProjectDocument({ ...project, objects: [area] })).toThrow("Unknown font");
    const parsed = parseProjectDocument({ ...project, fonts: [font], assets: [asset], objects: [area] });
    const parsedArea = parsed.objects[0];
    if (parsedArea.type !== "area") throw new Error("Expected area");
    expect(parsedArea.fillPattern).toBe("solid");
    expect(resolveAreaLabelStyle(parsed, parsedArea)).toMatchObject({ fontFamily: font.id, color: "#ff0000", fontSize: project.styles.label.fontSize });
    expect(isFontReferenced(parsed, font.id)).toBe(true);
    expect(isAssetReferenced(parsed, asset.id)).toBe(true);
    expect(() => applyCommand(parsed, { type: "font.remove", fontId: font.id })).toThrow("Font is referenced");
    expect(() => applyCommand(parsed, { type: "asset.remove", assetId: asset.id })).toThrow("Asset is referenced");
    expect(parseProjectDocument(JSON.parse(JSON.stringify(parsed))).objects[0]).toMatchObject({ labelStyle: area.labelStyle });
    const striped = parseProjectDocument({ ...project, fonts: [font], assets: [asset], objects: [{ ...area, fillPattern: "stripes" }] });
    expect(striped.objects[0]).toMatchObject({ fillPattern: "stripes" });
    const newAsset = { id: "tile-two", mediaType: "image/webp" as const, width: 10, height: 10, labelBackgroundName: "Another tile" };
    const imported = applyCommand(parsed, { type: "label-background.add", objectId: area.id, asset: newAsset });
    expect(imported.objects[0]).toMatchObject({ labelStyle: { ...area.labelStyle, background: { type: "asset", assetId: newAsset.id } } });
    const withArchetype = parseProjectDocument({ ...project, labelArchetypes: [...project.labelArchetypes!, { id: "city", name: "City", parentId: "default", style: { color: "#123456" } }], objects: [{ ...area, labelStyle: {}, labelArchetypeId: "city" }] });
    const styledArea = withArchetype.objects[0];
    if (styledArea.type !== "area") throw new Error("Expected area");
    expect(resolveAreaLabelStyle(withArchetype, styledArea).color).toBe("#123456");
    expect(applyCommand(withArchetype, { type: "label-archetype.remove", archetypeId: "city" }).objects[0]).toMatchObject({ labelArchetypeId: "default" });
  });

  it("preserves area names independently from rendered labels", () => {
    const project = createProject();
    const area = {
      id: "named-area", type: "area" as const, layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {},
      points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }],
      fill: "#ffffff", outline: "#000000", name: "Hidden meadow",
    };
    const parsed = parseProjectDocument({ ...project, objects: [area] });
    expect(parsed.objects[0]).toMatchObject({ name: "Hidden meadow" });
    expect(parsed.objects[0]).not.toHaveProperty("label");
    expect(parseProjectDocument(JSON.parse(JSON.stringify(parsed))).objects[0]).toMatchObject({ name: "Hidden meadow" });

    const renamed = applyCommand(parsed, { type: "object.update", objectId: area.id, updates: { name: "Quiet meadow" } });
    expect(renamed.objects[0]).toMatchObject({ name: "Quiet meadow" });
    expect(renamed.objects[0]).not.toHaveProperty("label");
  });

  it("resolves path label archetypes and tracks formatting asset references", () => {
    const project = createProject();
    const font = { id: "project-font-path", name: "Route Font", format: "woff2" as const };
    const asset = { id: "path-background", mediaType: "image/webp" as const, width: 10, height: 10, labelBackgroundName: "Path texture" };
    const path = {
      id: "path-label", type: "path" as const, layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {},
      points: [{ x: 0, y: 0 }, { x: 10, y: 10 }], stroke: "#000000", strokeWidth: 2,
      label: "River", labelArchetypeId: "river", labelStyle: { fontFamily: font.id, color: "#ff0000", background: { type: "asset" as const, assetId: asset.id } },
    };
    const document = parseProjectDocument({
      ...project,
      fonts: [font],
      assets: [asset],
      labelArchetypes: [...project.labelArchetypes!, { id: "river", name: "River", parentId: "default", style: { fontSize: 24, alignment: "center" as const } }],
      objects: [path],
    });
    const parsedPath = document.objects[0];
    if (parsedPath.type !== "path") throw new Error("Expected path");

    expect(resolvePathLabelStyle(document, parsedPath)).toMatchObject({ fontSize: 24, fontFamily: font.id, alignment: "center", color: "#ff0000" });
    expect(isFontReferenced(document, font.id)).toBe(true);
    expect(isAssetReferenced(document, asset.id)).toBe(true);
    expect(applyCommand(document, { type: "label-archetype.remove", archetypeId: "river" }).objects[0]).toMatchObject({ labelArchetypeId: "default" });
  });

  it("defaults legacy geometry to straight lines and validates smoothness", () => {
    const project = createProject();
    const base = { layerId: project.layers[0].id, position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {} };
    const path = { ...base, id: "path", type: "path", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], stroke: "#000000", strokeWidth: 2, label: undefined };
    const area = { ...base, id: "area", type: "area", points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }], fill: "#ffffff", outline: "#000000" };
    const legacy = parseProjectDocument({ ...project, objects: [path, area] });
    expect(legacy.objects).toMatchObject([{ smoothness: 0, opacity: 1 }, { smoothness: 0, opacity: 1, borderOpacity: 1 }]);
    const labeledPath = applyCommand(legacy, { type: "object.update", objectId: "path", updates: { label: "River" } });
    expect(parseProjectDocument(JSON.parse(JSON.stringify(labeledPath))).objects[0]).toMatchObject({ label: "River" });
    const labeled = applyCommand(legacy, { type: "object.update", objectId: "area", updates: { label: "Meadow" } });
    expect(parseProjectDocument(JSON.parse(JSON.stringify(labeled))).objects[1]).toMatchObject({ label: "Meadow" });
    expect(() => parseProjectDocument({ ...project, objects: [{ ...area, label: 123 }] })).toThrow();
    const updated = applyCommand(legacy, { type: "object.update", objectId: "path", updates: { smoothness: 0.75 } });
    expect(updated.objects).toMatchObject([{ smoothness: 0.75 }, { smoothness: 0 }]);
    const translucent = applyCommand(legacy, { type: "object.update", objectId: "path", updates: { opacity: 0.4 } });
    expect(parseProjectDocument(JSON.parse(JSON.stringify(translucent))).objects[0]).toMatchObject({ opacity: 0.4 });
    for (const opacity of [-0.1, 1.1, Infinity]) expect(() => applyCommand(legacy, { type: "object.update", objectId: "path", updates: { opacity } })).toThrow();
    for (const smoothness of [-0.1, 1.1, Infinity]) {
      expect(() => parseProjectDocument({ ...project, objects: [{ ...area, smoothness }] })).toThrow();
      expect(() => applyCommand(legacy, { type: "object.update", objectId: "path", updates: { smoothness } })).toThrow();
    }
  });

  it("keeps objects visible by default and supports per-object visibility updates", () => {
    const project = createProject();
    const label = {
      id: "visibility-label", type: "label" as const, layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {},
      text: "Visible by default", fontSize: 16, color: "#000000", alignment: "left" as const,
    };
    const document = parseProjectDocument({ ...project, objects: [label] });
    expect(document.objects[0].visible).toBeUndefined();

    const hidden = applyCommand(document, { type: "object.update", objectId: label.id, updates: { visible: false } });
    expect(hidden.objects[0].visible).toBe(false);
    expect(parseProjectDocument(JSON.parse(JSON.stringify(hidden))).objects[0].visible).toBe(false);

    const shown = applyCommand(hidden, { type: "object.update", objectId: label.id, updates: { visible: true } });
    expect(shown.objects[0].visible).toBe(true);
  });

  it("stores a default canvas background and applies canvas updates", () => {
    const project = createProject();
    expect(project.canvas.background).toBe("#252525");
    expect(project.styles.label.color).toBe("#e8eee8");

    const legacy = parseProjectDocument({ ...project, canvas: undefined });
    expect(legacy.canvas.background).toBe("#e9eaec");

    const updated = applyCommand(project, { type: "canvas.update", background: "#d8dde2" });
    expect(updated.canvas.background).toBe("#d8dde2");
  });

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
  it("round-trips an optional label leader endpoint", () => {
    const project = createProject();
    const label = {
      id: "label-leader", type: "label" as const, layerId: project.layers[0].id,
      position: { x: 10, y: 20 }, rotation: 0, zOrder: 0, styleOverrides: {},
      text: "Town", fontSize: 18, color: "#26332d", alignment: "left" as const,
      leaderEnd: { x: 130, y: -45 },
    };

    expect(parseProjectDocument({ ...project, objects: [label] }).objects[0]).toMatchObject({ leaderEnd: label.leaderEnd });
    expect(() => parseProjectDocument({ ...project, objects: [{ ...label, leaderEnd: { x: Infinity, y: 0 } }] })).toThrow();
  });
  it("validates and round-trips label culling size", () => {
    const project = createProject();
    const label = {
      id: "culling-label", type: "label" as const, layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {},
      text: "Town", fontSize: 18, color: "#000000", alignment: "left" as const,
    };
    const legacy = parseProjectDocument({ ...project, objects: [label] });
    expect(legacy.objects[0]).not.toHaveProperty("cullingSize");
    const updated = applyCommand(legacy, { type: "object.update", objectId: label.id, updates: { cullingSize: 42 } });
    expect(parseProjectDocument(JSON.parse(JSON.stringify(updated))).objects[0]).toMatchObject({ cullingSize: 42 });
    for (const cullingSize of [0, -1, Infinity]) expect(() => applyCommand(legacy, { type: "object.update", objectId: label.id, updates: { cullingSize } })).toThrow();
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

  it("resolves label styles through archetype parents and per-label overrides", () => {
    const project = createProject();
    const archetypes = [
      { id: "place", name: "Place", style: { fontSize: 24, color: "#123456" } },
      { id: "city", name: "City", parentId: "place", style: { alignment: "center" as const } },
    ];
    const label = {
      id: "city-label", type: "label" as const, layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: { color: "#abcdef" },
      archetypeId: "city", text: "Harbor", fontSize: 18, color: "#26332d", alignment: "left" as const,
    };
    const doc = parseProjectDocument({ ...project, labelArchetypes: archetypes, objects: [label] });
    const resolved = resolveLabelStyle(doc, doc.objects[0] as typeof label);

    expect(resolved).toMatchObject({ fontSize: 24, fontFamily: "DM Sans", letterSpacing: 0, color: "#abcdef", alignment: "center", background: null, glowEnabled: false, glowColor: "#ffffff", glowSize: 2, glowStrength: 1, glowBlur: 8 });

    const resetLabel = { ...doc.objects[0], styleOverrides: {} } as typeof label;
    expect(resolveLabelStyle(doc, resetLabel).color).toBe("#123456");

    const optionalValueLabel = { ...label, archetypeId: "city", styleOverrides: { fontFamily: undefined } };
    const optionalValueDocument = parseProjectDocument({ ...project, labelArchetypes: archetypes, objects: [optionalValueLabel] });
    expect(resolveLabelStyle(optionalValueDocument, optionalValueDocument.objects[0] as typeof label).fontFamily).toBe("DM Sans");
  });

  it("rejects circular label archetype inheritance", () => {
    const project = createProject();
    expect(() => parseProjectDocument({
      ...project,
      labelArchetypes: [
        { id: "one", name: "One", parentId: "two", style: {} },
        { id: "two", name: "Two", parentId: "one", style: {} },
      ],
    })).toThrow("Circular label archetype inheritance");
  });

  it("updates project defaults and archetypes through editor commands", () => {
    const project = createProject();
    const withDefault = applyCommand(project, { type: "label-default.update", updates: { fontSize: 20 } });
    const withArchetype = applyCommand(withDefault, {
      type: "label-archetype.add",
      archetype: { id: "city", name: "City", parentId: "default", style: { alignment: "center" } },
    });
    const label = {
      id: "city-label", type: "label" as const, layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {},
      archetypeId: "city", text: "Harbor", fontSize: 18, color: "#26332d", alignment: "left" as const,
    };
    const withLabel = applyCommand(withArchetype, { type: "object.add", object: label });
    expect(resolveLabelStyle(withLabel, withLabel.objects[0] as typeof label)).toMatchObject({ fontSize: 20, alignment: "center" });

    const updatedArchetype = applyCommand(withLabel, {
      type: "label-archetype.update", archetypeId: "city", updates: { style: { fontSize: 26 } },
    });
    expect(resolveLabelStyle(updatedArchetype, updatedArchetype.objects[0] as typeof label).fontSize).toBe(26);
    const resetArchetype = applyCommand(updatedArchetype, { type: "label-archetype.style-reset", archetypeId: "city", property: "fontSize" });
    expect(resetArchetype.labelArchetypes?.find((item) => item.id === "city")?.style).not.toHaveProperty("fontSize");
    expect(resolveLabelStyle(resetArchetype, resetArchetype.objects[0] as typeof label).fontSize).toBe(20);
  });

  it("removes an archetype and reassigns its labels and children", () => {
    const project = createProject();
    const label = {
      id: "city-label", type: "label" as const, layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: { color: "#abcdef" },
      archetypeId: "city", text: "Harbor", fontSize: 18, color: "#26332d", alignment: "left" as const,
    };
    const document = parseProjectDocument({ ...project, objects: [label], labelArchetypes: [
      ...project.labelArchetypes!,
      { id: "city", name: "City", parentId: "default", style: { fontSize: 24 } },
      { id: "capital", name: "Capital", parentId: "city", style: { alignment: "center" } },
    ] });
    const result = applyCommand(document, { type: "label-archetype.remove", archetypeId: "city" });
    expect(result.labelArchetypes?.map((item) => item.id)).toEqual(["default", "capital"]);
    expect(result.labelArchetypes?.find((item) => item.id === "capital")).toMatchObject({ parentId: "default", style: { alignment: "center" } });
    expect(result.objects[0]).toMatchObject({ archetypeId: "default", styleOverrides: { color: "#abcdef" } });
    expect(() => applyCommand(result, { type: "label-archetype.remove", archetypeId: "default" })).toThrow("Cannot remove the default label archetype");
    expect(() => applyCommand(result, { type: "label-archetype.remove", archetypeId: "missing" })).toThrow("Unknown label archetype");
  });

  it("adds image metadata and its object atomically", () => {
    const project = createProject();
    const asset = { id: "asset-1", mediaType: "image/webp" as const, width: 640, height: 480 };
    const image = {
      id: "image-1",
      type: "image" as const,
      name: "World map.png",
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
    const renamed = applyCommand(result, { type: "object.update", objectId: image.id, updates: { name: "Atlas" } });
    expect(renamed.objects[0]).toMatchObject({ name: "Atlas" });
    expect(parseProjectDocument(JSON.parse(JSON.stringify(renamed))).objects[0]).toMatchObject({ name: "Atlas" });
  });
});